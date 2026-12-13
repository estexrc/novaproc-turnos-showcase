-- ============================================================
-- F-BUG7 / Bug #27 — el CHECK appointments_date_not_past (Bug #12) se re-evalúa
-- en todo UPDATE y bloquea ediciones de turnos pasados (acknowledge, cron FALTÓ).
-- Se reemplaza por un trigger que solo valida al INSERT o al cambiar
-- appointment_date. Mantiene la barrera contra agendar/reagendar en el pasado.
-- ============================================================

BEGIN;

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_date_not_past;

CREATE OR REPLACE FUNCTION public.enforce_appointment_date_not_past()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.appointment_date < (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date THEN
    RAISE EXCEPTION 'appointment_date (%) no puede ser anterior a hoy (AR)', NEW.appointment_date
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointment_date_not_past ON public.appointments;
CREATE TRIGGER trg_appointment_date_not_past
  BEFORE INSERT OR UPDATE OF appointment_date ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_date_not_past();

COMMIT;
