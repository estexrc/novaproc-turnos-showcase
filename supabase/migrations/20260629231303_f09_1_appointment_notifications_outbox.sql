-- =====================================================================
-- F09.1 — Cola de notificaciones (outbox) + RLS + triggers + clinics.phone
-- =====================================================================
-- Capa de DATOS del patrón outbox de notificaciones por email (feature doc
-- F09 §4.1–4.3). Crea la cola `appointment_notifications`, su RLS staff-scoped,
-- los triggers que ENCOLAN desde `appointments`, y la columna `clinics.phone`.
--
-- ALCANCE (F09.1): los triggers SOLO ENCOLAN (INSERT en la cola). El empujón
--   HTTP (`net.http_post` a la Edge Function `dispatch-notifications`) NO se
--   cablea acá — se agrega en F09.5, cuando la función exista. pg_net se
--   instaló en la migración previa (20260629231302) pero todavía no se invoca.
--   Hasta F09.5 las filas quedan `pending` y nadie las procesa: es esperado.
--
-- COMPLIANCE (Ley 26.529): la cola NO guarda PHI (ni nombre, ni email, ni
--   datos clínicos). Solo appointment_id / type / status / metadata de envío.
--   El payload del paciente se arma por JOIN al despachar (F09.5).
--
-- EXPAND-ONLY (no destructivo): solo ADD COLUMN / CREATE TABLE / CREATE
--   FUNCTION / CREATE TRIGGER. No se toca `clinics.address` (ya existe en
--   baseline) ni los triggers existentes de `appointments`.
--
-- Idempotente: ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS,
--   CREATE OR REPLACE FUNCTION, DROP POLICY/TRIGGER IF EXISTS antes de crear.
-- Transaccional: BEGIN/COMMIT — cualquier fallo hace ROLLBACK completo.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) clinics.phone (nullable, expand-only). `address` ya existe en baseline.
-- ---------------------------------------------------------------------
ALTER TABLE public.clinics ADD COLUMN IF NOT EXISTS phone text;

COMMENT ON COLUMN public.clinics.phone IS
  'Teléfono de contacto de la clínica. F09.1: lo consumen los templates de '
  'notificación (pie de contacto) en el despacho por email. Nullable.';

-- ---------------------------------------------------------------------
-- 2) Tabla `appointment_notifications` (cola + log + idempotencia)
--    SIN columnas de PHI: el payload se trae por JOIN al despachar.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_notifications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id    uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  -- clinic_id denormalizado (P2): permite RLS staff-scoped sin JOIN.
  clinic_id         uuid NOT NULL REFERENCES public.clinics(id),
  type              text NOT NULL
                    CONSTRAINT appointment_notifications_type_check
                    CHECK (type IN ('CONFIRMATION','CANCELLATION','REMINDER_24H')),
  status            text NOT NULL DEFAULT 'pending'
                    CONSTRAINT appointment_notifications_status_check
                    CHECK (status IN ('pending','sent','failed','delivered','bounced','complained')),
  resend_message_id text,        -- NULL hasta el envío; mapea con resend-webhook
  sent_at           timestamptz, -- NULL hasta el envío
  error             text,        -- último error de despacho
  created_at        timestamptz DEFAULT now(),
  -- Idempotencia: una sola notificación por (turno, tipo). Los triggers
  -- encolan con ON CONFLICT DO NOTHING; el reenvío de confirmación hace
  -- ON CONFLICT DO UPDATE (reset a 'pending').
  CONSTRAINT appointment_notifications_appointment_type_key UNIQUE (appointment_id, type)
);

-- Índice por status: el despachador (F09.5) filtra `pending` eficiente.
CREATE INDEX IF NOT EXISTS idx_appointment_notifications_status
  ON public.appointment_notifications (status);

COMMENT ON TABLE public.appointment_notifications IS
  'Cola/outbox de notificaciones por email a pacientes (F09). Sin PHI: el '
  'payload se arma por JOIN al despachar. La escritura entra solo por la '
  'función de encolado SECURITY DEFINER (triggers) y, a futuro, por el '
  'despachador (service_role). authenticated solo lee (RLS staff-scoped).';

-- ---------------------------------------------------------------------
-- 3) GRANTs mínimos + RLS
--    Supabase aplica default privileges que otorgan acceso de tabla a
--    anon/authenticated. Revocamos para dejar SOLO lo necesario:
--    authenticated → SELECT (gateado por la policy). Nada para anon.
--    Sin INSERT/UPDATE/DELETE para authenticated/anon: la escritura entra
--    por la función SECURITY DEFINER (salta RLS) y, a futuro, service_role.
-- ---------------------------------------------------------------------
REVOKE ALL ON TABLE public.appointment_notifications FROM anon, authenticated;
GRANT SELECT ON TABLE public.appointment_notifications TO authenticated;

ALTER TABLE public.appointment_notifications ENABLE ROW LEVEL SECURITY;

-- SELECT: solo staff de la misma clínica. get_staff_clinic_id() retorna NULL
-- para pacientes → clinic_id = NULL es false → el paciente NO lee la cola.
DROP POLICY IF EXISTS appointment_notifications_select_staff ON public.appointment_notifications;
CREATE POLICY appointment_notifications_select_staff ON public.appointment_notifications
  FOR SELECT TO authenticated
  USING (clinic_id = public.get_staff_clinic_id());

COMMENT ON POLICY appointment_notifications_select_staff ON public.appointment_notifications IS
  'F09.1: SELECT solo para staff de la misma clínica (get_staff_clinic_id()). '
  'El paciente no lee la cola. No hay policy de INSERT/UPDATE/DELETE: la '
  'escritura es exclusiva del canal SECURITY DEFINER / service_role.';

-- ---------------------------------------------------------------------
-- 4) Canal de mutación autorizado: funciones SECURITY DEFINER + triggers.
--    SECURITY DEFINER (owner postgres) es deliberado: el INSERT en la cola
--    debe SALTAR la RLS (no hay policy de INSERT para authenticated). El
--    patrón replica handle_audit_log / enforce_deactivation_channel: la
--    función no toma input del usuario — deriva todo de NEW —, así que no
--    introduce decisión de autorización explotable. REVOKE EXECUTE de
--    PUBLIC/anon/authenticated (mismo posture que handle_audit_log): las
--    funciones trigger no se pueden llamar directo igual ("trigger functions
--    can only be called as triggers"), y Postgres NO chequea EXECUTE al
--    disparar el trigger, así que revocar no impide el encolado.
-- ---------------------------------------------------------------------

-- 4.1 Encolar (CONFIRMATION / CANCELLATION): INSERT idempotente.
--     El tipo llega por argumento del trigger (TG_ARGV[0]).
CREATE OR REPLACE FUNCTION public.enqueue_appointment_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.appointment_notifications (appointment_id, clinic_id, type)
  VALUES (NEW.id, NEW.clinic_id, TG_ARGV[0])
  ON CONFLICT (appointment_id, type) DO NOTHING;
  RETURN NEW;
END;
$$;

-- 4.2 Reenvío de confirmación (reprogramación): UPSERT que RESETEA la fila
--     CONFIRMATION a 'pending' para re-despacho con el nuevo horario/.ics.
CREATE OR REPLACE FUNCTION public.reset_confirmation_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.appointment_notifications (appointment_id, clinic_id, type)
  VALUES (NEW.id, NEW.clinic_id, 'CONFIRMATION')
  ON CONFLICT (appointment_id, type) DO UPDATE
    SET status = 'pending',
        resend_message_id = NULL,
        sent_at = NULL,
        error = NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_appointment_notification() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_confirmation_notification() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.enqueue_appointment_notification() IS
  'F09.1: encola una notificación (tipo vía TG_ARGV[0]) con ON CONFLICT DO '
  'NOTHING. SECURITY DEFINER para saltar RLS. Solo invocada por triggers.';
COMMENT ON FUNCTION public.reset_confirmation_notification() IS
  'F09.1: reabre la CONFIRMATION (UPSERT a pending) en una reprogramación, '
  'para re-despacho con el nuevo horario. SECURITY DEFINER. Solo por trigger.';

-- ---------------------------------------------------------------------
-- 5) Triggers en `appointments`.
--    ORDEN DE EJECUCIÓN: Postgres dispara los AFTER ROW por orden alfabético
--    del nombre del trigger. Los existentes son:
--      - trg_appointment_date_not_past  (BEFORE INSERT/UPDATE OF appointment_date) → corre antes, distinto timing.
--      - trg_audit_appointments         (AFTER INSERT/UPDATE/DELETE).
--    Nombramos los nuevos con prefijo `trg_notify_*`, que ordena DESPUÉS de
--    `trg_audit_appointments` (audit < notify). El orden no es funcionalmente
--    relevante (audit escribe en audit_logs; estos encolan en otra tabla; son
--    independientes), pero queda registrado: auditoría primero, encolado después.
-- ---------------------------------------------------------------------

-- 5.1 CONFIRMATION — AFTER INSERT. Excluye bloqueos, turnos sin paciente y
--     walk-in ya atendido (ASISTIÓ).
DROP TRIGGER IF EXISTS trg_notify_appointment_confirmation ON public.appointments;
CREATE TRIGGER trg_notify_appointment_confirmation
  AFTER INSERT ON public.appointments
  FOR EACH ROW
  WHEN (
    NEW.status NOT IN ('BLOCKED')
    AND NEW.patient_id IS NOT NULL
    AND NEW.status <> 'ASISTIÓ'
  )
  EXECUTE FUNCTION public.enqueue_appointment_notification('CONFIRMATION');

-- 5.2 CANCELLATION — AFTER UPDATE OF status, solo en la transición a CANCELADO.
DROP TRIGGER IF EXISTS trg_notify_appointment_cancellation ON public.appointments;
CREATE TRIGGER trg_notify_appointment_cancellation
  AFTER UPDATE OF status ON public.appointments
  FOR EACH ROW
  WHEN (
    NEW.status = 'CANCELADO'
    AND OLD.status IS DISTINCT FROM 'CANCELADO'
    AND NEW.patient_id IS NOT NULL
  )
  EXECUTE FUNCTION public.enqueue_appointment_notification('CANCELLATION');

-- 5.3 REPROGRAMACIÓN — AFTER UPDATE OF appointment_date, start_time. Resetea
--     la CONFIRMATION a pending para reenvío. Excluye bloqueos, cancelados y
--     walk-in atendido.
DROP TRIGGER IF EXISTS trg_notify_appointment_reschedule ON public.appointments;
CREATE TRIGGER trg_notify_appointment_reschedule
  AFTER UPDATE OF appointment_date, start_time ON public.appointments
  FOR EACH ROW
  WHEN (
    NEW.patient_id IS NOT NULL
    AND NEW.status NOT IN ('BLOCKED','CANCELADO','ASISTIÓ')
  )
  EXECUTE FUNCTION public.reset_confirmation_notification();

COMMIT;
