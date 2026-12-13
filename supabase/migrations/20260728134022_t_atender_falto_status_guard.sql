-- ============================================================
-- T-ATENDER-FALTO / Bug #45 — el botón "Atender" de la card MEDICO/OWNER de
-- Turnos.jsx usaba una denylist de un solo valor (disabled solo si
-- status==='CONFIRMADO'), lo que dejaba "Atender" habilitado para turnos
-- FALTÓ/CANCELADO (y cualquier status distinto de CONFIRMADO/ATENDIDO) sin
-- ninguna barrera server-side: se podía crear una consultation real y pisar
-- el status del turno a ATENDIDO. Fix de cliente (allowlist, este mismo
-- ciclo) + 2 triggers de validación puntuales, sin convertir el flujo en RPC
-- transaccional (deuda registrada aparte).
-- Ver docs/audits/AUDIT-ATENDER-FALTO-0.md.
-- ============================================================

BEGIN;

-- 1) BEFORE INSERT en consultations: si el insert referencia un appointment,
-- ese appointment debe estar en ASISTIÓ o ATENDIDO. appointment_id NULL SÍ es
-- un caso legítimo (handleUpdateVitals en HistoriaClinica.jsx inserta signos
-- vitales sin turno activo, appointment_id: null explícito) y no se valida
-- acá. ATENDIDO se admite además de ASISTIÓ porque el seed histórico
-- (scripts/seed/05-appointments.mjs) escribe turnos ya en su estado final
-- ATENDIDO y recién después adjunta su consultation, sin pasar por ASISTIÓ —
-- mismo patrón esperado de un backfill/importación histórica legítima. No
-- reabre el hallazgo original: FALTÓ/CANCELADO/PENDIENTE/CONFIRMADO siguen
-- bloqueados.
CREATE OR REPLACE FUNCTION public.enforce_consultation_appointment_asistio()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  IF NEW.appointment_id IS NOT NULL THEN
    SELECT status INTO v_status
    FROM public.appointments
    WHERE id = NEW.appointment_id;

    IF v_status NOT IN ('ASISTIÓ', 'ATENDIDO') THEN
      RAISE EXCEPTION 'No se puede crear una consulta para un turno que no está ASISTIÓ ni ATENDIDO (status actual: %)', v_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_consultation_appointment_asistio ON public.consultations;
CREATE TRIGGER trg_consultation_appointment_asistio
  BEFORE INSERT ON public.consultations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_consultation_appointment_asistio();

-- 2) BEFORE UPDATE en appointments: bloquear la transición a ATENDIDO desde
-- cualquier status que no sea ASISTIÓ o ATENDIDO (idempotente). Cualquier
-- UPDATE que no ponga status en ATENDIDO pasa sin tocar.
CREATE OR REPLACE FUNCTION public.enforce_appointment_atendido_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'ATENDIDO' AND OLD.status NOT IN ('ASISTIÓ', 'ATENDIDO') THEN
    RAISE EXCEPTION 'No se puede marcar ATENDIDO un turno en status % (debe estar ASISTIÓ)', OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointment_atendido_transition ON public.appointments;
CREATE TRIGGER trg_appointment_atendido_transition
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_atendido_transition();

COMMIT;
