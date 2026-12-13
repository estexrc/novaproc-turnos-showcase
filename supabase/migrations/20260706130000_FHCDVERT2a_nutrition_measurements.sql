-- =====================================================================
-- F-HCD-VERT.2a — capa de datos del vertical Nutrición
-- =====================================================================
-- AS-IS: docs/audits/AUDIT-F-HCD-VERT-as-is.md §(d)(f)(g)(h)
--
-- Alcance (2a): SOLO capa de datos — tabla `nutrition_measurements`, su RLS
--   staff-scoped, extensión de `handle_audit_log()` (whitelist estructural),
--   y seed (doctor Nutrición + mediciones de ejemplo). SIN frontend (.2b/.2c).
--
-- Modelo de columnas (AS-IS §(f), insumo 7): solo peso_kg y talla_cm son
--   NOT NULL (mínimo para imc); el resto del set InBody es opcional — una
--   medición puede no traer todos los campos, igual que los vitales
--   generales de consultations (text sin rangos clínicos, por diseño P5.4).
--   imc es GENERATED STORED: la DB lo calcula, nunca se acepta en el insert.
--
-- RLS: AS-IS §(h) confirma que la policy "ALL" de medications (multidisci-
--   plinaria, sin filtro de autoría) NO es el molde acá. Se usa en cambio el
--   par staff-scoped de consultations (SELECT staff / INSERT-UPDATE por
--   autor vía doctor_id = auth.uid()), verificado contra pg_policies en la
--   DB local antes de escribir esta migración — coincide exactamente con
--   consultations_select_staff / consultations_insert_by_author /
--   consultations_update_by_author. Ventana D4: UPDATE solo el mismo día
--   calendario AR de carga, y solo por el propio autor. Sin policy DELETE:
--   inmutabilidad (Ley 26.529), mismo patrón que consultations/medications.
--
-- NOTA DE DESVÍO (CLAUDE.md regla #6, no negociable — "nunca CURRENT_DATE
--   en constraints, siempre (now() AT TIME ZONE 'America/Argentina/
--   Buenos_Aires')::date"): la tarjeta especificaba la ventana D4 con
--   'America/Argentina/Cordoba'. Se usa acá 'America/Argentina/Buenos_Aires'
--   —la zona horaria estándar del resto del sistema (TODAY_AR en
--   scripts/seed/_shared.mjs, Bug #12)— para no introducir una segunda zona
--   horaria de referencia. Ambas dan el mismo resultado hoy (ambas UTC-3,
--   sin DST), así que esto es un cambio de consistencia, no un fix de bug.
--   Reportado explícitamente para confirmar o corregir.
--
-- Auditoría (D1/D9): se recrea handle_audit_log() reproduciendo el cuerpo
--   íntegro vigente (confirmado byte-idéntico contra AS-IS §(g) y contra
--   pg_get_functiondef() en la DB local antes de este cambio) + una entrada
--   nueva en el CASE TG_TABLE_NAME con whitelist ESTRUCTURAL (sin PHI: nunca
--   peso/grasa/circunferencias/notas). No se toca el guard de profiles, el
--   EXCEPTION WHEN OTHERS (TD-#42), search_path, SECURITY DEFINER, ni
--   ningún otro texto de la función.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Tabla nutrition_measurements
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.nutrition_measurements (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  clinic_id           uuid NOT NULL REFERENCES public.clinics(id),
  consultation_id     uuid REFERENCES public.consultations(id) ON DELETE SET NULL,
  doctor_id           uuid NOT NULL REFERENCES public.doctors(id),
  peso_kg             numeric NOT NULL,
  talla_cm            numeric NOT NULL,
  imc                 numeric GENERATED ALWAYS AS (peso_kg / ((talla_cm / 100) * (talla_cm / 100))) STORED,
  masa_muscular_kg    numeric,
  masa_grasa_kg       numeric,
  grasa_corporal_pct  numeric,
  circ_cintura_cm     numeric,
  circ_cadera_cm      numeric,
  circ_brazo_cm       numeric,
  notas               text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.nutrition_measurements IS
  'Mediciones antropométricas del vertical Nutrición (F-HCD-VERT.2). imc es '
  'GENERATED STORED (peso_kg/talla_cm), nunca se inserta manualmente. Sin '
  'policy DELETE: inmutable (Ley 26.529), igual que consultations/medications.';

COMMENT ON COLUMN public.nutrition_measurements.doctor_id IS
  'NOT NULL: autoría requerida para la ventana D4 (UPDATE mismo día, solo '
  'autor) y para la whitelist de auditoría. Por eso el FK no tiene ON '
  'DELETE SET NULL (no se puede anular una columna NOT NULL) — en la '
  'práctica un doctor nunca se hard-deletea (la baja es deactivated_at en '
  'profiles), así que esto no bloquea ningún flujo real.';

-- Curva por paciente: lectura acotada por patient_id, ordenada por fecha.
CREATE INDEX IF NOT EXISTS idx_nutrition_measurements_patient_created
  ON public.nutrition_measurements (patient_id, created_at);

CREATE INDEX IF NOT EXISTS idx_nutrition_measurements_clinic_id
  ON public.nutrition_measurements (clinic_id);

-- ---------------------------------------------------------------------
-- 2) RLS — molde staff-scoped de consultations (NO el ALL de medications).
-- ---------------------------------------------------------------------
ALTER TABLE public.nutrition_measurements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "nutrition_measurements_select_staff" ON public.nutrition_measurements;
CREATE POLICY "nutrition_measurements_select_staff"
  ON public.nutrition_measurements
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "nutrition_measurements_insert_by_author" ON public.nutrition_measurements;
CREATE POLICY "nutrition_measurements_insert_by_author"
  ON public.nutrition_measurements
  FOR INSERT
  WITH CHECK (
    clinic_id = public.get_staff_clinic_id()
    AND doctor_id = auth.uid()
  );

-- Ventana D4: editable solo por el autor y solo el mismo día calendario AR
-- de la carga. Ver "NOTA DE DESVÍO" en el header sobre la zona horaria.
DROP POLICY IF EXISTS "nutrition_measurements_update_by_author_sameday" ON public.nutrition_measurements;
CREATE POLICY "nutrition_measurements_update_by_author_sameday"
  ON public.nutrition_measurements
  FOR UPDATE
  USING (
    clinic_id = public.get_staff_clinic_id()
    AND doctor_id = auth.uid()
    -- created_at::date SIN "AT TIME ZONE" castea con el TimeZone de la
    -- sesión (típicamente UTC), no con AR — a la noche (UTC-3) da un día
    -- distinto al de now() AT TIME ZONE 'America/Argentina/Buenos_Aires'.
    -- Confirmado con prueba manual (ventana D4 fallaba falsamente cerca de
    -- medianoche AR). Ambos lados deben convertir explícitamente a AR.
    AND (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
        = (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
  )
  WITH CHECK (
    clinic_id = public.get_staff_clinic_id()
    AND doctor_id = auth.uid()
  );

-- Sin policy DELETE (inmutabilidad, Ley 26.529) — deliberado, no un olvido.

-- ---------------------------------------------------------------------
-- 3) handle_audit_log(): whitelist estructural para nutrition_measurements.
--    Cuerpo íntegro reproducido desde 20260706120000_FHOTFIXAUDITLOG1_...sql
--    (confirmado byte-idéntico contra la DB local antes de este cambio).
--    ÚNICO cambio real respecto de esa versión: la entrada nueva en el
--    CASE TG_TABLE_NAME (bloque 1). Todo lo demás es texto idéntico.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_audit_log()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
  v_target_id       UUID;
  v_clinic_id       UUID;
  v_metadata        JSONB := '{}'::jsonb;
  v_whitelist       TEXT[];
  v_before          JSONB;
  v_after           JSONB;
  v_changed_columns JSONB;
BEGIN
  -- Whitelist de metadata por tabla (D1): nunca la fila completa. Tabla sin
  -- entrada explícita -> whitelist vacía -> metadata '{}' (fail-closed: no
  -- filtrar nada es más seguro que exponer todo).
  v_whitelist := CASE TG_TABLE_NAME
    WHEN 'appointments' THEN
      ARRAY['doctor_id','patient_id','appointment_date','start_time','status','tipo','es_sobreturno']
    WHEN 'consultations' THEN
      ARRAY['appointment_id','patient_id','doctor_id','is_private','restricted_at','restricted_by']
    WHEN 'profiles' THEN
      ARRAY['role','clinic_id','deactivated_at','deactivated_by']
    WHEN 'nutrition_measurements' THEN
      ARRAY['patient_id','clinic_id','consultation_id','doctor_id','created_at']
    ELSE
      ARRAY[]::TEXT[]
  END;

  -- Resolver campos según operación. id/clinic_id existen en las 3 tablas
  -- auditadas (AS-IS §5) — acceso directo seguro, sin relación con el guard
  -- de profiles (no son columnas exclusivas de una tabla).
  IF (TG_OP = 'DELETE') THEN
    v_target_id := OLD.id;
    v_clinic_id := OLD.clinic_id;

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_before
      FROM jsonb_each(to_jsonb(OLD)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    v_metadata := jsonb_build_object('before', v_before);

  ELSIF (TG_OP = 'INSERT') THEN
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_after
      FROM jsonb_each(to_jsonb(NEW)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    v_metadata := jsonb_build_object('after', v_after);

  ELSE -- UPDATE
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_before
      FROM jsonb_each(to_jsonb(OLD)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_after
      FROM jsonb_each(to_jsonb(NEW)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    -- changed_columns: comparación OLD vs NEW COMPLETA (no acotada al
    -- whitelist) — solo nombres de columna, nunca valores.
    SELECT COALESCE(jsonb_agg(o.key ORDER BY o.key), '[]'::jsonb)
      INTO v_changed_columns
      FROM jsonb_each(to_jsonb(OLD)) AS o(key, value)
      JOIN jsonb_each(to_jsonb(NEW)) AS n(key, value) ON o.key = n.key
      WHERE o.value IS DISTINCT FROM n.value;

    v_metadata := jsonb_build_object(
      'before', v_before,
      'after', v_after,
      'changed_columns', v_changed_columns
    );
  END IF;

  -- Filtro para tabla profiles (BAJO-1, semántica preservada exactamente):
  -- saltar SOLO el UPDATE de fila no-PACIENTE sin cambio sensible (role /
  -- clinic_id / deactivated_at). El resto cae al logging existente:
  -- PACIENTE en cualquier op; no-PACIENTE INSERT/DELETE; no-PACIENTE UPDATE
  -- con cambio sensible.
  --
  -- GUARD SEGURO (AS-IS §1.b): a diferencia de BAJO-1, el acceso a
  -- NEW.role/OLD.role/OLD.clinic_id/NEW.clinic_id/OLD.deactivated_at/
  -- NEW.deactivated_at vive DENTRO de un IF cuya condición externa es
  -- ÚNICAMENTE TG_TABLE_NAME = 'profiles'. Para appointments/consultations
  -- ese IF externo da FALSE y el bloque interno nunca se alcanza, por lo
  -- que PL/pgSQL nunca intenta resolver esos campos contra el tuple
  -- descriptor de esas tablas (mismo patrón, probado seguro, del baseline
  -- pre-F01).
  IF (TG_TABLE_NAME = 'profiles') THEN
    IF (TG_OP = 'UPDATE'
        AND NEW.role <> 'PACIENTE'
        AND OLD.role           IS NOT DISTINCT FROM NEW.role
        AND OLD.clinic_id      IS NOT DISTINCT FROM NEW.clinic_id
        AND OLD.deactivated_at IS NOT DISTINCT FROM NEW.deactivated_at)
    THEN
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (
    auth.uid(),
    v_clinic_id,
    TG_OP,
    TG_TABLE_NAME,
    v_target_id,
    v_metadata
  );

  IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;

EXCEPTION WHEN OTHERS THEN
  -- TD-#42: fuera de alcance de esta tarjeta, se preserva byte-idéntico.
  RAISE WARNING 'handle_audit_log: fallo auditando % en % — %', TG_OP, TG_TABLE_NAME, SQLERRM;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

DROP TRIGGER IF EXISTS trg_audit_nutrition_measurements ON public.nutrition_measurements;
CREATE TRIGGER trg_audit_nutrition_measurements
  AFTER INSERT OR UPDATE OR DELETE ON public.nutrition_measurements
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

COMMIT;
