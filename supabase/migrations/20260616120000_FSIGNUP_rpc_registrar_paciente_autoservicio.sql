-- F-SIGNUP-LIFECYCLE · SL.2 — RPC registrar_paciente_autoservicio
-- ============================================================================
-- Núcleo del auto-registro de un solo paso (Ruta A). El cliente la llama como
-- `anon` JUSTO DESPUÉS de signUp, SIN sesión, pasándole la identidad por
-- parámetro (p_user_id desde data.user.id). Decide en el alta:
--   - VINCULAR a una ficha pre-cargada (match exacto por co-llave dni+fecha_nac), o
--   - CREAR una ficha nueva (autoservicio, forma dual profiles+patients 1:1).
--
-- Invocable por `anon` + SECURITY DEFINER ⇒ su seguridad depende ENTERA del
-- guard interno (ver invariantes 1-7 abajo). No confía en auth.uid() (sería NULL
-- sin sesión): la identidad llega por p_user_id y se valida contra auth.users.
--
-- search_path TO '' ⇒ TODAS las refs schema-qualified (public.*, auth.*).
-- Patrón de migración: idempotente (CREATE OR REPLACE + GRANT), BEGIN/COMMIT.
--
-- Retorno (anti-enumeración): jsonb { status } con SOLO 3 valores visibles:
--   'ok'               → vinculó | creó | multi-match creó (NEUTRO, no distingue)
--   'clinica_invalida' → la clínica no existe (ver NOTA-1)
--   'request_invalida' → p_user_id no existe en auth.users
-- La distinción linked/created/reconciliacion_pendiente vive SOLO en audit_logs.
--
-- NOTA-1: el invariante 2 valida que la clínica EXISTE Y está ACTIVA
--   (clinics.active = true). La columna clinics.active se agrega en la migración
--   previa 20260616110000_clinics_add_active_column.sql (cimiento que también
--   usará el portal superadmin). Inexistente e inactiva devuelven el MISMO
--   clinica_invalida (anti-enumeración: no se distingue cuál de las dos).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.registrar_paciente_autoservicio(
  p_user_id        uuid,
  p_clinic_id      uuid,
  p_dni            text,
  p_fecha_nac      date,
  p_accepted_terms boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_email       text;
  v_full_name   text;
  v_match_count int;
  v_target_id   uuid;
  v_updated     int;
  v_new_id      uuid;
BEGIN
  -- ── Invariante 1a — Usuario real ────────────────────────────────────────
  -- full_name y email se LEEN de auth.users (no se reciben por parámetro).
  -- Si el auth user no existe ⇒ request_invalida, cero escrituras.
  SELECT u.email, u.raw_user_meta_data->>'full_name'
    INTO v_email, v_full_name
  FROM auth.users u
  WHERE u.id = p_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'request_invalida');
  END IF;

  -- ── Invariante 1b — One-shot / idempotente ──────────────────────────────
  -- Si este auth user YA tiene un profile vinculado ⇒ no-op idempotente (ok).
  -- NO se gatea por email_confirmed_at: funciona con confirmación ON y OFF.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = p_user_id) THEN
    RETURN jsonb_build_object('status', 'ok');
  END IF;

  -- ── Invariante 2 — Clínica válida (existe Y activa) ──────────────────────
  -- Inexistente O inactiva (active = false) ⇒ clinica_invalida, cero escrituras.
  -- Mismo código para ambas (anti-enumeración).
  IF NOT EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = p_clinic_id AND c.active) THEN
    RETURN jsonb_build_object('status', 'clinica_invalida');
  END IF;

  -- ── Invariante 3 — Match estricto por co-llave (tenant-scoped) ───────────
  -- SOLO perfiles PACIENTE huérfanos (user_id NULL) de ESTA clínica con
  -- dni + fecha_nac exactos. Nunca toca perfiles ya vinculados ni de otra clínica.
  SELECT count(*)
    INTO v_match_count
  FROM public.profiles p
  WHERE p.clinic_id  = p_clinic_id
    AND p.dni        = p_dni
    AND p.birth_date = p_fecha_nac
    AND p.role       = 'PACIENTE'
    AND p.user_id IS NULL;

  IF v_match_count = 1 THEN
    -- Exactamente 1 match ⇒ VINCULAR (gana la ficha del admin).
    SELECT p.id
      INTO v_target_id
    FROM public.profiles p
    WHERE p.clinic_id  = p_clinic_id
      AND p.dni        = p_dni
      AND p.birth_date = p_fecha_nac
      AND p.role       = 'PACIENTE'
      AND p.user_id IS NULL;

    -- UPDATE con guard `user_id IS NULL` (invariante 3: nunca pisar un vínculo
    -- existente, incluso ante una carrera entre dos altas por la misma ficha).
    -- accepted_terms: gana el consentimiento declarado en el alta por el paciente
    -- que se auto-registra (consintió en el form).
    UPDATE public.profiles p
       SET user_id        = p_user_id,
           accepted_terms = p_accepted_terms,
           updated_at     = now()
     WHERE p.id = v_target_id
       AND p.user_id IS NULL;

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF v_updated = 1 THEN
      -- Asegurar la fila patients 1:1 (PK compartida con profiles.id). Crear si
      -- falta, no duplicar.
      INSERT INTO public.patients (id, invitation_status, clinic_id)
      VALUES (v_target_id, 'pending', p_clinic_id)
      ON CONFLICT (id) DO NOTHING;

      RETURN jsonb_build_object('status', 'ok');
    END IF;
    -- v_updated = 0 ⇒ la ficha fue vinculada por otra request entre el SELECT y
    -- el UPDATE (carrera). Cae a la rama CREATE para dejar al usuario operativo.
  END IF;

  -- ── Invariante 4 (sin match) + 5 (multi-match) — CREAR ficha dual ────────
  -- v_match_count = 0  → autoservicio nuevo.
  -- v_match_count >= 2 → datos sucios del admin: NO adivinar ⇒ crear fresco +
  --                      flag de reconciliación en audit_logs.
  -- gen_random_uuid() vive en pg_catalog (built-in PG13+), siempre en el search_path
  -- implícito aun con search_path TO ''. No se schema-qualifica.
  v_new_id := gen_random_uuid();

  -- Forma dual: profiles (id ≠ user_id) + patients 1:1. role forzado a PACIENTE.
  INSERT INTO public.profiles (
    id, user_id, full_name, email, role, clinic_id, dni, birth_date, accepted_terms
  ) VALUES (
    v_new_id, p_user_id, v_full_name, v_email, 'PACIENTE', p_clinic_id,
    p_dni, p_fecha_nac, p_accepted_terms
  );

  INSERT INTO public.patients (id, invitation_status, clinic_id)
  VALUES (v_new_id, 'pending', p_clinic_id)
  ON CONFLICT (id) DO NOTHING;

  IF v_match_count >= 2 THEN
    -- Invariante 5 — flag "reconciliación pendiente" para el admin.
    -- Se inserta DIRECTO en audit_logs: insert_audit_log() no sirve aquí porque
    -- (a) su whitelist solo admite VIEW/EXPORT/PRINT/RESTRICTION_BLOCKED y
    -- (b) usa auth.uid() (NULL sin sesión). audit_logs.user_id → FK profiles.id,
    -- por eso se usa v_new_id (el profile recién creado), no p_user_id.
    -- metadata NO incluye DNI (PHI): el admin reconcilia vía target_id + clínica.
    INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
    VALUES (
      v_new_id, p_clinic_id, 'SIGNUP_AUTOSERVICIO_RECONCILIACION_PENDIENTE',
      'profiles', v_new_id,
      jsonb_build_object('match_count', v_match_count,
                         'reason', 'multiple_precarga_misma_collave')
    );
  END IF;

  RETURN jsonb_build_object('status', 'ok');

EXCEPTION
  -- Concurrencia: dos altas del MISMO p_user_id en paralelo. El índice único
  -- parcial idx_profiles_user_id (user_id WHERE NOT NULL) hace fallar al segundo
  -- INSERT/UPDATE. Idempotente ⇒ devolver ok (el vínculo ya quedó hecho).
  WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'ok');
END;
$function$;

COMMENT ON FUNCTION public.registrar_paciente_autoservicio(uuid, uuid, text, date, boolean) IS
  'F-SIGNUP-LIFECYCLE SL.2: auto-registro de un solo paso. Llamada por anon post-signUp '
  'sin sesión; la identidad llega por p_user_id (validado contra auth.users). Match exacto '
  'por (clinic_id, dni, birth_date, role=PACIENTE, user_id NULL): 1 match → vincula; '
  '0 → crea dual profiles+patients; >=2 → crea + flag de reconciliación en audit_logs. '
  'Retorno neutro anti-enumeración: ok | clinica_invalida | request_invalida. '
  'Clínica válida = existe Y active = true (inexistente e inactiva ⇒ clinica_invalida).';

-- GRANT a anon + authenticated: DEBE poder llamarse SIN sesión (anon), y también
-- con sesión (confirmación OFF deja sesión inmediata).
GRANT EXECUTE ON FUNCTION public.registrar_paciente_autoservicio(uuid, uuid, text, date, boolean)
  TO anon, authenticated;

-- ── Post-guard (estilo del repo): la función existe y es SECURITY DEFINER ────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE proname = 'registrar_paciente_autoservicio' AND prosecdef = true
  ) THEN
    RAISE EXCEPTION 'SL.2 POST-GUARD: registrar_paciente_autoservicio() ausente o sin SECURITY DEFINER';
  END IF;
END;
$$;

COMMIT;
