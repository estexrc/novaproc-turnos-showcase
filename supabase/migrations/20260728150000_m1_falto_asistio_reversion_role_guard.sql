-- ============================================================
-- M1 (MAYOR) / fast-follow de T-FALTO-REVERSION — cerrar server-side la
-- reversión FALTÓ→ASISTIÓ (y toda transición →ASISTIÓ) para roles no
-- autorizados. Ver docs/audits/AUDIT-FALTO-REVERSION-post.md §Eje 2 / M1.
--
-- Contexto: el gate "sólo un rol autorizado revierte FALTÓ→ASISTIÓ" era 100%
-- de cliente. La policy FMR_01 (20260603120000, UPDATE de paciente) no tiene
-- WITH CHECK ni restringe status, y el trigger existente
-- enforce_appointment_atendido_transition sólo veta →ATENDIDO. Un PACIENTE
-- (o un MEDICO) podía auto-revertir su propio no-show vía PostgREST,
-- falseando la métrica de ausentismo que motivó el pedido de Legal
-- (Ley 25.326, derecho de rectificación acotado a personal autorizado).
-- Mismo patrón que Bug #44 / F-RLS-ROLE-CLINICAL: gate de cliente sin
-- barrera de datos.
--
-- Fix: barrera aditiva por trigger (NO se toca la policy FMR_01 existente —
-- la barrera va por trigger). Rechaza NEW.status='ASISTIÓ' cuando
-- OLD.status IS DISTINCT FROM 'ASISTIÓ' y el caller no es staff autorizado.
-- Allowlist: ADMIN, OWNER, RECEPCIONISTA (mismo criterio que la UI, vía
-- get_my_role()). PACIENTE y MEDICO quedan vetados por este camino.
--
-- Decisión is_superadmin(): NO se agrega bypass. El precedente para TRIGGERS
-- del proyecto es enforce_appointment_atendido_transition (20260728134022),
-- que NO bypassea superadmin ni usa SECURITY DEFINER — sólo las RLS policies
-- llevan el `is_superadmin() OR ...`. Esta barrera calca ese estilo de
-- trigger. superadmin opera cross-tenant desde /superadmin (contratos/
-- clínicas), no revierte turnos individuales; y el trigger hermano ya lo
-- veta simétricamente en →ATENDIDO.
--
-- Manejo de rol NULL (fail-closed): get_my_role() devuelve NULL para anon,
-- service_role (auth.uid() NULL) o staff dado de baja (deactivated_at). Se
-- bloquea ese caso. Verificado (Eje 4 del audit, re-enumerado) que NINGÚN
-- write-path legítimo con rol NULL hace →ASISTIÓ: el cron
-- limpiar-turnos-ausentes escribe →FALTÓ (no dispara esta barrera), los
-- seeds INSERTan (BEFORE UPDATE no aplica; sin filas ASISTIÓ), y las RPCs que
-- tocan appointments setean doctor_id / duration_minutes, nunca status.
-- La transición legítima CONFIRMADO→ASISTIÓ del check-in de recepción corre
-- como RECEPCIONISTA autenticado → get_my_role()='RECEPCIONISTA' → pasa.
--
-- Convenciones (calcadas de enforce_appointment_atendido_transition):
--   SET search_path = '', sin SECURITY DEFINER (INVOKER; tablas calificadas
--   public.*), USING ERRCODE = 'check_violation', mensaje sin PHI (sólo
--   embebe el rol / valores de status), CREATE OR REPLACE + DROP TRIGGER IF
--   EXISTS (idempotente), BEGIN/COMMIT.
--
-- Además, m2 (MENOR, hardening del audit §Eje 4): se re-declara
-- enforce_consultation_appointment_asistio con el guard NULL-safe
-- (IF v_status IS NULL OR v_status NOT IN (...)). Va como CREATE OR REPLACE
-- ACÁ y NO editando 20260728134022, que ya está aplicada en STG.
-- ============================================================

BEGIN;

-- 1) M1 — BEFORE UPDATE en appointments: bloquear la transición a ASISTIÓ
-- desde cualquier status distinto de ASISTIÓ cuando el caller no está en la
-- allowlist de staff. Cualquier UPDATE que no ponga status en ASISTIÓ, o que
-- lo deje en ASISTIÓ sin cambiarlo (ASISTIÓ→ASISTIÓ, no-op), pasa sin tocar.
CREATE OR REPLACE FUNCTION public.enforce_appointment_asistio_role_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'ASISTIÓ'
     AND OLD.status IS DISTINCT FROM 'ASISTIÓ'
     AND NOT (
       COALESCE(public.get_my_role(), '') = ANY (ARRAY['ADMIN', 'OWNER', 'RECEPCIONISTA'])
     )
  THEN
    RAISE EXCEPTION 'Solo personal autorizado (ADMIN, OWNER, RECEPCIONISTA) puede marcar un turno como ASISTIÓ (rol actual: %)', COALESCE(public.get_my_role(), '(sin rol)')
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointment_asistio_role_guard ON public.appointments;
CREATE TRIGGER trg_appointment_asistio_role_guard
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_asistio_role_guard();

-- 2) m2 — endurecer enforce_consultation_appointment_asistio: si el SELECT no
-- encuentra fila (turno inexistente o no visible bajo RLS), v_status=NULL y
-- `NULL NOT IN (...)` evaluaba a NULL → el IF no se cumplía → el insert
-- procedía. Con `v_status IS NULL OR ...` el guard es fail-closed. El resto
-- de la función queda idéntico a 20260728134022 (que NO se edita). El
-- appointment_id NULL sigue siendo un caso legítimo (signos vitales sin turno
-- activo) y ni entra a este bloque.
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

    IF v_status IS NULL OR v_status NOT IN ('ASISTIÓ', 'ATENDIDO') THEN
      RAISE EXCEPTION 'No se puede crear una consulta para un turno que no está ASISTIÓ ni ATENDIDO (status actual: %)', v_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- El trigger trg_consultation_appointment_asistio ya existe (20260728134022)
-- y apunta a esta función por nombre; el CREATE OR REPLACE lo actualiza sin
-- recrear el trigger.

COMMIT;
