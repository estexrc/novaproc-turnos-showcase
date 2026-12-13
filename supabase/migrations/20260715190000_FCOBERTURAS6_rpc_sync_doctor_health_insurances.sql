-- =====================================================================
-- F-COBERTURAS.6 — hotfix post-auditoría: RPC transaccional
-- sync_doctor_health_insurances (cierra AUDIT-F-COBERTURAS-post.md
-- §2.1 y §1.3).
-- =====================================================================
-- CONTEXTO:
--   AUDIT-F-COBERTURAS-post.md (2026-07-15) encontró 2 hallazgos medios:
--   §2.1: syncDoctorHealthInsurances (src/lib/doctorHealthInsurances.js)
--     hacía DELETE + INSERT en DOS round-trips PostgREST separados, SIN
--     transacción — reproduce, carácter por carácter, el mismo bug #37
--     (T-WRITE-INTEGRITY) ya corregido para `schedules` vía la RPC
--     guardar_agenda_medico. Si el INSERT fallaba tras el DELETE, el
--     médico quedaba con MENOS coberturas de las que tenía antes de
--     editar (pérdida parcial silenciosa).
--   §1.3 (menor): `dhi_manage` (policy existente — NO se toca en esta
--     migración, PROHIBIDO explícito de esta tarjeta) no cruza
--     doctor_id contra la clínica real del médico — un ADMIN/OWNER de
--     la clínica A podría, en teoría, insertar una fila con doctor_id
--     de un médico de clínica B (si conoce/adivina ese uuid) + clinic_id
--     propio (A). Mismo gap que #37 cerró para schedules vía un guard
--     de integridad en la RPC.
--
-- DECISIÓN DE PATRÓN (2026-07-15, confirmada con el Arquitecto): el
--   molde real de guardar_agenda_medico es FULL-REPLACE (DELETE de
--   TODOS los bloques del médico + INSERT de TODOS los del payload) +
--   SECURITY INVOKER — decisión D8 del proyecto (documentada en
--   20260707150000_FLABORDERS1_lab_schema_rls_rpc_audit.sql y reusada
--   ahí para F-LAB-ORDERS): "RPCs transaccionales en SECURITY INVOKER —
--   la RLS de las tablas nuevas es la barrera de autorización real; las
--   funciones solo aportan atomicidad + guards de integridad". Esta RPC
--   sigue D8 (SECURITY INVOKER — dhi_manage sigue siendo la barrera de
--   authz real, no se reimplementa acá) pero NO hace full-replace: hace
--   DIFF server-side (DELETE de las que sobran + INSERT de las que
--   faltan) para preservar `created_at` de las filas no tocadas — mismo
--   criterio que ya usaba el diff client-side de F-COBERTURAS.2 que
--   esta RPC reemplaza.
--
-- GUARD DE ROL (defensa en profundidad, NO reemplaza a dhi_manage):
--   mismo criterio que la policy — get_my_role() ∈ {ADMIN,OWNER} AND
--   clinic_id (del caller) = get_staff_clinic_id(). Necesario pese a
--   SECURITY INVOKER porque get_staff_clinic_id() devuelve clínica para
--   cualquier staff (excluye solo PACIENTE) — MEDICO/RECEPCIONISTA
--   igual quedan vetados acá con un mensaje explícito, además de por
--   dhi_manage.
--
-- GUARD DE INTEGRIDAD (cierra §1.3 para el camino RPC, sin tocar
--   dhi_manage): p_doctor_id debe pertenecer a get_staff_clinic_id()
--   vía `doctors` — mismo check, calcado, de guardar_agenda_medico. El
--   gap de §1.3 en la policy en sí (escritura directa a la tabla, fuera
--   de esta RPC) queda como riesgo aceptado y documentado (recomendación
--   del audit, no aplicada — tocar dhi_manage está prohibido en esta
--   tarjeta).
--
-- clinic_id SIEMPRE se deriva de get_staff_clinic_id() (server-side),
-- NUNCA del payload del cliente — invariante P2 de siempre.
--
-- Array vacío o NULL = borrar todas las declaraciones del médico
-- (semántica D4 de F-COBERTURAS.md — debe seguir funcionando igual que
-- con el diff client-side anterior).
--
-- search_path = '' ⇒ refs schema-qualified (public.*), mismo criterio
-- que guardar_agenda_medico (SECURITY INVOKER).
-- =====================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_doctor_health_insurances(
  p_doctor_id            uuid,
  p_health_insurance_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_clinic uuid;
  v_ids    uuid[];
  v_count  integer;
BEGIN
  -- 1. Clínica del caller (helper canónico; retorna NULL para PACIENTE y no-staff).
  v_clinic := public.get_staff_clinic_id();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'El usuario no pertenece a una clínica válida';
  END IF;

  -- 2. Guard de rol: mismo criterio que dhi_manage (ADMIN/OWNER del tenant).
  --    Defensa en profundidad — dhi_manage (RLS, sin tocar) sigue siendo
  --    la barrera de autorización real bajo SECURITY INVOKER.
  IF NOT (public.get_my_role() = ANY (ARRAY['ADMIN','OWNER'])) THEN
    RAISE EXCEPTION 'No autorizado: se requiere rol ADMIN u OWNER';
  END IF;

  -- 3. GUARD DE INTEGRIDAD (cierra audit §1.3 para el camino RPC): el
  --    médico debe pertenecer a la clínica del caller. (Bajo INVOKER, la
  --    RLS de `doctors` también acota este SELECT al tenant del caller —
  --    defensa redundante, igual que en guardar_agenda_medico.)
  IF NOT EXISTS (
    SELECT 1 FROM public.doctors
    WHERE id = p_doctor_id AND clinic_id = v_clinic
  ) THEN
    RAISE EXCEPTION 'El médico no pertenece a la clínica del usuario';
  END IF;

  -- Normaliza el payload: NULL o array vacío = "sin declaración" (D4) =
  -- borrar todas las filas existentes del médico.
  v_ids := COALESCE(p_health_insurance_ids, ARRAY[]::uuid[]);

  -- 4. DIFF server-side contra el estado actual (cierra audit §2.1):
  --    DELETE de las que sobran + INSERT de las que faltan, en la misma
  --    transacción que los guards de arriba — cualquier fallo revierte
  --    todo (a diferencia de los 2 round-trips PostgREST sin transacción
  --    del diff client-side que esta RPC reemplaza).
  DELETE FROM public.doctor_health_insurances
  WHERE doctor_id = p_doctor_id
    AND clinic_id = v_clinic
    AND health_insurance_id <> ALL (v_ids);

  INSERT INTO public.doctor_health_insurances (doctor_id, health_insurance_id, clinic_id)
  SELECT DISTINCT p_doctor_id, hi_id, v_clinic
  FROM unnest(v_ids) AS hi_id
  ON CONFLICT (doctor_id, health_insurance_id) DO NOTHING;

  -- Cantidad final persistida para este médico (feedback al caller, sin
  -- datos sensibles — mismo criterio que guardar_agenda_medico).
  SELECT count(*) INTO v_count
  FROM public.doctor_health_insurances
  WHERE doctor_id = p_doctor_id AND clinic_id = v_clinic;

  RETURN v_count;
END;
$function$;

COMMENT ON FUNCTION public.sync_doctor_health_insurances(uuid, uuid[]) IS
  'F-COBERTURAS.6 (hotfix post-audit, cierra §2.1/§1.3 de AUDIT-F-COBERTURAS-post.md): '
  'canal ATÓMICO de sincronización de coberturas aceptadas por un médico. Envuelve el '
  'diff (DELETE de las que sobran + INSERT de las que faltan) de doctor_health_insurances '
  'en una sola transacción ⇒ rollback total ante cualquier fallo (antes eran 2 round-trips '
  'PostgREST sin transacción y un INSERT fallido dejaba al médico con menos coberturas de '
  'las que tenía). SECURITY INVOKER (molde D8/guardar_agenda_medico): dhi_manage sigue '
  'siendo la barrera de authz real; la función agrega atomicidad + guard de rol (defensa '
  'en profundidad) + guard de integridad (el médico pertenece a la clínica del caller) y '
  'deriva clinic_id de get_staff_clinic_id(), nunca del payload. Array vacío/NULL = borrar '
  'todas las declaraciones del médico (D4 de F-COBERTURAS.md).';

-- Permisos: solo `authenticated` puede ejecutarla (dhi_manage hace el resto).
REVOKE EXECUTE ON FUNCTION public.sync_doctor_health_insurances(uuid, uuid[]) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.sync_doctor_health_insurances(uuid, uuid[]) TO authenticated;

-- ── Post-guard (estilo del repo): existe y es SECURITY INVOKER ───────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'sync_doctor_health_insurances'
      AND p.prosecdef = false  -- false = SECURITY INVOKER
  ) THEN
    RAISE EXCEPTION 'POST-GUARD FCOBERTURAS6: sync_doctor_health_insurances() ausente o no es SECURITY INVOKER';
  END IF;
END;
$$;

COMMIT;
