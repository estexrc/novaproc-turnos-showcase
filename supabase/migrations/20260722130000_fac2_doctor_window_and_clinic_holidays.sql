-- =====================================================================
-- F-AGENDA-CONTROL.2 — Anticipación máxima de reserva (por médico) +
-- Feriados / días no laborables (por clínica). Migración expand-only.
-- =====================================================================
-- Insumos: docs/features/active/F-AGENDA-CONTROL.md §4 (diseño, D1-D10) +
--   docs/audits/AUDIT-F-AGENDA-CONTROL-as-is.md (AS-IS, FAC.0).
--
-- Timestamp deliberadamente posterior a 20260722120000 (reservado por
-- 20260722120000_FHCDEXPORT1_audit_hcd_full_export.sql, en otra branch
-- todavía no mergeada a este worktree) — orden garantizado cuando ambas
-- branches converjan en main (regla del Arquitecto, FAC.1 hallazgo 2).
--
-- Decisiones cerradas para esta tarjeta (F-AGENDA-CONTROL.md §7):
--   D1: columna nueva doctors.reservation_max_days (integer, CHECK >= 0,
--       nullable). NULL = sin límite. La columna dormida
--       clinics.reservation_max_days (F05.1) NO se toca ni se consume acá.
--   D2: el límite aplica SOLO a PACIENTE. Staff sin límite.
--   D4: feriados = entidad nueva clinic_holidays, NO se reusa BLOCKED.
--   D5: feriados solo a nivel clínica, sin location_id en v1.
--   D6: solo fechas puntuales, sin recurrencia ni catálogo nacional.
--   D7: barrera server — trigger hermano de enforce_appointment_date_not_past
--       (molde F-BUG7, no se toca el trigger existente), SOLO dispara para
--       get_my_role() = 'PACIENTE' (NULL/staff/service_role pasan). Rechaza
--       si appointment_date excede hoy_AR + reservation_max_days del médico
--       (si no es NULL) o si cae en un feriado de la clínica del turno.
--       search_path = '', referencias public. calificadas.
--   D9: sin auto-cancelación/auto-reprogramación al declarar un feriado —
--       eso es responsabilidad de la UI de Ajustes (FAC.4), no de esta
--       migración.
--   D10: clinic_holidays se audita — whitelist ['holiday_date','reason'],
--       cero PHI.
--
-- RLS de clinic_holidays — molde calcado de locations (F-LOCATIONS.1,
-- 20260715162638_floc1_locations_schema_rls_rpc.sql) + la policy
-- "Superadmin todo" explícita (molde de clinics, no presente en locations
-- pero pedida para esta tabla): select staff (get_staff_clinic_id), select
-- patient (patrón dual user_id/id sobre profiles), manage ADMIN/OWNER,
-- superadmin FOR ALL.
--
-- doctors.reservation_max_days no requiere cambios de RLS: doctors_all_
-- admin_or_owner (FOR ALL) ya cubre la escritura de ADMIN/OWNER sobre
-- cualquier columna de la ficha médica.
--
-- handle_audit_log() se recrea reproduciendo el cuerpo íntegro VIGENTE
--   (20260722110000_FHOTFIXHCDDOCS1_audit_log_appointments_and_annul_integrity.sql
--   — la migración más reciente que la toca; verificado por búsqueda, sin
--   redefiniciones posteriores) + el único cambio real: la whitelist suma
--   la rama 'clinic_holidays'. Lección de FHOTFIXHCDDOCS1 aplicada: NO se
--   reproduce de memoria ni desde una migración vieja.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) doctors.reservation_max_days (D1)
-- ---------------------------------------------------------------------
ALTER TABLE public.doctors
  ADD COLUMN reservation_max_days integer
    CONSTRAINT doctors_reservation_max_days_check CHECK (reservation_max_days >= 0);

COMMENT ON COLUMN public.doctors.reservation_max_days IS
  'Anticipación máxima (días) para que un PACIENTE reserve un turno con este '
  'médico (F-AGENDA-CONTROL D1). NULL = sin límite (comportamiento actual). '
  'Editable en Profesionales.jsx (ADMIN) y Ajustes.jsx (OWNER, Ficha Médica). '
  'Aplica SOLO a PACIENTE (D2) — enforced por trg_appointment_patient_window. '
  'No confundir con la columna dormida clinics.reservation_max_days (F05.1, '
  'SuperAdmin-only, sin consumir).';

-- ---------------------------------------------------------------------
-- 2) Tabla public.clinic_holidays (D4-D6)
-- ---------------------------------------------------------------------
CREATE TABLE public.clinic_holidays (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id     uuid NOT NULL REFERENCES public.clinics(id),
  holiday_date  date NOT NULL,
  reason        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clinic_holidays_clinic_date_unique UNIQUE (clinic_id, holiday_date)
);

CREATE INDEX idx_clinic_holidays_clinic_id ON public.clinic_holidays (clinic_id);

COMMENT ON TABLE public.clinic_holidays IS
  'Feriados / días no laborables por clínica (F-AGENDA-CONTROL D4-D6). Fechas '
  'puntuales, sin recurrencia ni catálogo nacional, sin location_id en v1 '
  '(D5). Oculto en el portal paciente (DatePicker + motor de slots, FAC.5); '
  'visible pero no bloqueante para staff en Calendario (D7, FAC.6). Gestión '
  'en Ajustes.jsx (ADMIN/OWNER, FAC.4).';

-- ---------------------------------------------------------------------
-- 3) RLS de clinic_holidays — molde locations + "Superadmin todo" (clinics)
-- ---------------------------------------------------------------------
ALTER TABLE public.clinic_holidays ENABLE ROW LEVEL SECURITY;

CREATE POLICY "clinic_holidays_select" ON public.clinic_holidays
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

-- Paciente (lectura — el portal necesita ocultar el feriado en el DatePicker)
CREATE POLICY "clinic_holidays_select_patient" ON public.clinic_holidays
  FOR SELECT
  USING (
    clinic_id IN (
      SELECT clinic_id FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    )
  );

-- ADMIN/OWNER del tenant (gestión completa: alta/baja de feriados, FAC.4)
CREATE POLICY "clinic_holidays_manage" ON public.clinic_holidays
  FOR ALL
  USING (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  )
  WITH CHECK (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  );

CREATE POLICY "Superadmin todo clinic_holidays" ON public.clinic_holidays
  FOR ALL
  USING (is_superadmin())
  WITH CHECK (is_superadmin());

-- ---------------------------------------------------------------------
-- 4) Trigger de fecha PACIENTE-only (D7) — hermano de
--    enforce_appointment_date_not_past (molde F-BUG7), sin tocarlo. Dos
--    criterios independientes (OR): ventana del médico y feriado de
--    clínica. Mismo evento de disparo (BEFORE INSERT OR UPDATE OF
--    appointment_date) que el trigger de no-pasado — orden de ejecución
--    determinístico por nombre (trg_appointment_date_not_past corre antes
--    que trg_appointment_patient_window, alfabético).
--
--    SECURITY INVOKER (default, sin especificar SECURITY DEFINER — mismo
--    estilo que enforce_appointment_date_not_past): las SELECT contra
--    doctors y clinic_holidays corren con los privilegios del caller,
--    cubiertas por las RLS ya existentes (doctors_select_patient) y las de
--    arriba (clinic_holidays_select_patient). get_my_role() es SECURITY
--    DEFINER y resuelve su propio acceso a profiles.
--
--    No interfiere con el seed: éste corre como service_role
--    (get_my_role() → NULL), así que el early-return cubre tanto los
--    inserts históricos (offsets negativos) como los futuros (+2/+5) sin
--    necesidad de deshabilitar este trigger (a diferencia de
--    trg_appointment_date_not_past, que el seed sí deshabilita para poder
--    insertar fechas pasadas — ver FAC.1 hallazgo 1).
--
--    appointments.clinic_id es NULLABLE en schema (revisión del Arquitecto
--    de FAC.2): el chequeo de feriado NO compara contra NEW.clinic_id
--    directo — resuelve v_clinic_id := COALESCE(NEW.clinic_id,
--    doctors.clinic_id) primero, porque `clinic_id = NULL` en SQL nunca es
--    true y dejaría pasar en silencio un feriado real si el payload no trae
--    clinic_id. La ventana (reservation_max_days) no necesita esta
--    resolución — no depende de clinic_id.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_patient_appointment_window()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_max_days      integer;
  v_doctor_clinic uuid;
  v_clinic_id     uuid;
BEGIN
  IF public.get_my_role() IS DISTINCT FROM 'PACIENTE' THEN
    RETURN NEW;
  END IF;

  SELECT reservation_max_days, clinic_id INTO v_max_days, v_doctor_clinic
  FROM public.doctors
  WHERE id = NEW.doctor_id;

  IF v_max_days IS NOT NULL
     AND NEW.appointment_date > ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + v_max_days)
  THEN
    RAISE EXCEPTION 'appointment_date (%) excede la anticipación máxima permitida (% días) para este médico', NEW.appointment_date, v_max_days
      USING ERRCODE = 'check_violation';
  END IF;

  -- appointments.clinic_id es nullable en schema (revisión del Arquitecto,
  -- FAC.2): NEW.clinic_id = NULL comparado contra clinic_holidays.clinic_id
  -- nunca es true (semántica NULL de SQL), así que el chequeo de feriado
  -- pasaría en silencio sin este fallback. Se resuelve la clínica real vía
  -- doctors.clinic_id cuando el payload no la trae.
  v_clinic_id := COALESCE(NEW.clinic_id, v_doctor_clinic);

  IF EXISTS (
    SELECT 1 FROM public.clinic_holidays
    WHERE clinic_id = v_clinic_id AND holiday_date = NEW.appointment_date
  ) THEN
    RAISE EXCEPTION 'appointment_date (%) es un feriado de la clínica, no disponible para reservar', NEW.appointment_date
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointment_patient_window ON public.appointments;
CREATE TRIGGER trg_appointment_patient_window
  BEFORE INSERT OR UPDATE OF appointment_date ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_patient_appointment_window();

COMMENT ON FUNCTION public.enforce_patient_appointment_window() IS
  'F-AGENDA-CONTROL D7: barrera server PACIENTE-only (get_my_role() = '
  '''PACIENTE''; NULL/staff/service_role pasan) — rechaza INSERT o cambio de '
  'appointment_date que exceda doctors.reservation_max_days del médico (si '
  'no es NULL) o que caiga en clinic_holidays de la clínica del turno '
  '(clinic_id resuelto vía COALESCE(NEW.clinic_id, doctors.clinic_id) — '
  'appointments.clinic_id es nullable en schema). Hermana de '
  'enforce_appointment_date_not_past (F-BUG7), no la reemplaza.';

-- ---------------------------------------------------------------------
-- 5) Whitelist de auditoría (D10) — handle_audit_log(): cuerpo íntegro
--    vigente (20260722110000_FHOTFIXHCDDOCS1, confirmado sin
--    redefiniciones posteriores), único cambio real: nueva rama
--    'clinic_holidays' → ['holiday_date','reason'] (cero PHI). Todo lo
--    demás es texto idéntico.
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
      ARRAY['doctor_id','patient_id','appointment_date','start_time','status','tipo','es_sobreturno','duration_minutes','location_id']
    WHEN 'consultations' THEN
      ARRAY['appointment_id','patient_id','doctor_id','is_private','restricted_at','restricted_by']
    WHEN 'profiles' THEN
      ARRAY['role','clinic_id','deactivated_at','deactivated_by']
    WHEN 'nutrition_measurements' THEN
      ARRAY['patient_id','clinic_id','consultation_id','doctor_id','created_at']
    WHEN 'studies_and_results' THEN
      ARRAY['patient_id','consultation_id','clinic_id','study_type','study_date']
    WHEN 'lab_orders' THEN
      ARRAY['estado','origen_tipo','doctor_id','completada_el','completada_por','clinic_id']
    WHEN 'lab_order_items' THEN
      ARRAY['order_id','catalog_id','clinic_id']
    WHEN 'clinical_documents' THEN
      ARRAY['patient_id','doctor_id','document_type','annulled_at','annulled_by']
    WHEN 'clinic_holidays' THEN
      ARRAY['holiday_date','reason']
    ELSE
      ARRAY[]::TEXT[]
  END;

  -- Resolver campos según operación. id/clinic_id existen en las tablas
  -- auditadas — acceso directo seguro, sin relación con el guard de
  -- profiles (no son columnas exclusivas de una tabla).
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
  -- GUARD SEGURO: el acceso a NEW.role/OLD.role/OLD.clinic_id/NEW.clinic_id/
  -- OLD.deactivated_at/NEW.deactivated_at vive DENTRO de un IF cuya
  -- condición externa es ÚNICAMENTE TG_TABLE_NAME = 'profiles'. Para el
  -- resto de las tablas ese IF externo da FALSE y el bloque interno nunca
  -- se alcanza, por lo que PL/pgSQL nunca intenta resolver esos campos
  -- contra el tuple descriptor de otras tablas.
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

DROP TRIGGER IF EXISTS trg_audit_clinic_holidays ON public.clinic_holidays;
CREATE TRIGGER trg_audit_clinic_holidays
  AFTER INSERT OR UPDATE OR DELETE ON public.clinic_holidays
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

COMMIT;
