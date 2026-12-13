-- =====================================================================
-- T-FAC-CLEANUP.1 — Fail-closed de enforce_patient_appointment_window()
-- para el caso PACIENTE + doctor_id cross-tenant.
-- =====================================================================
-- Insumos: docs/audits/AUDIT-F-AGENDA-CONTROL-post.md (observación residual
--   del Arquitecto sobre el "límite de diseño conocido" anotado al cerrar
--   FAC.2 — ver §8 de docs/features/closed/F-AGENDA-CONTROL.md).
--
-- Hoy (fail-open, hallazgo): si el caller es PACIENTE y NEW.doctor_id NO
-- pertenece a su clínica (o no existe), el SELECT contra public.doctors
-- devuelve 0 filas bajo RLS (doctors_select_patient) — v_max_days y
-- v_doctor_clinic quedan NULL y AMBOS chequeos (ventana y feriado) se
-- saltean en silencio, dejando pasar el INSERT/UPDATE. La contención hoy
-- depende exclusivamente de la RLS de INSERT de appointments (que exige
-- coherencia de tenant), no de este trigger.
--
-- Fix (fail-closed): si get_my_role() = 'PACIENTE' y el SELECT no
-- encuentra fila (NOT FOUND), se rechaza explícitamente con
-- ERRCODE 'check_violation' — ya no se asume "sin límite" ante la
-- ausencia de datos. No se toca el trigger (trg_appointment_patient_window)
-- ni su firma — mismo evento de disparo, mismo nombre de función,
-- CREATE OR REPLACE puro. No se toca handle_audit_log ni ninguna otra
-- función. §10 de migrations-md.md verificado: única definición previa de
-- enforce_patient_appointment_window() es 20260722130000_fac2_..., de ahí
-- se parte sin modificaciones salvo el bloque fail-closed agregado.
-- =====================================================================

BEGIN;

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

  -- T-FAC-CLEANUP.1 (fail-closed): un PACIENTE cuyo doctor_id no resuelve
  -- ninguna fila bajo RLS (cross-tenant, o doctor_id inexistente) no debe
  -- saltear los chequeos de ventana/feriado por falta de datos — se
  -- rechaza explícito en vez de dejar pasar el turno en silencio.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se pudo verificar el médico (doctor_id %) para validar la ventana de reserva del paciente — turno rechazado', NEW.doctor_id
      USING ERRCODE = 'check_violation';
  END IF;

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

COMMENT ON FUNCTION public.enforce_patient_appointment_window() IS
  'F-AGENDA-CONTROL D7 + T-FAC-CLEANUP.1: barrera server PACIENTE-only '
  '(get_my_role() = ''PACIENTE''; NULL/staff/service_role pasan) — rechaza '
  'INSERT o cambio de appointment_date que exceda doctors.reservation_max_days '
  'del médico (si no es NULL) o que caiga en clinic_holidays de la clínica '
  'del turno (clinic_id resuelto vía COALESCE(NEW.clinic_id, '
  'doctors.clinic_id) — appointments.clinic_id es nullable en schema). '
  'Fail-closed (T-FAC-CLEANUP.1): si el SELECT contra doctors no encuentra '
  'fila para el PACIENTE (cross-tenant o doctor_id inexistente), rechaza '
  'explícito en vez de saltear los chequeos. Hermana de '
  'enforce_appointment_date_not_past (F-BUG7), no la reemplaza.';

COMMIT;
