-- ============================================================================
-- Migración: Ampliar insert_audit_log con acción RESTRICTION_BLOCKED
-- Fecha: 2026-05-05
-- Tarea: 4 de 11 del plan "Restricción de visibilidad en consultas"
--
-- Cambios:
--   - CREATE OR REPLACE FUNCTION insert_audit_log con la lista de acciones
--     ampliada para incluir 'RESTRICTION_BLOCKED'.
--
-- Uso de la nueva acción:
--   Cuando un médico que NO es autor abre la HCD de un paciente y la lista
--   de consultas previas incluye una consulta restringida (placeholder),
--   el frontend invoca insert_audit_log con action = 'RESTRICTION_BLOCKED'.
--   Esto registra el intento de acceso bloqueado para auditoría.
--
-- NO toca:
--   - Triggers automáticos (trg_audit_profiles, trg_audit_appointments,
--     trg_audit_consultations) — siguen capturando mutaciones automáticamente.
--   - La función handle_audit_log() que usan los triggers.
--   - La tabla audit_logs (sigue inmutable).
--   - Las policies de audit_logs (siguen siendo SELECT-only para ADMIN).
--
-- Nota:
--   Esta es la única forma supported de insertar manualmente en audit_logs
--   desde el cliente. Cualquier otra acción (VIEW, EXPORT, PRINT,
--   RESTRICTION_BLOCKED) que no esté en la lista, lanza excepción.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.insert_audit_log(
  p_clinic_id     uuid,
  p_action        text,
  p_target_table  text,
  p_target_id     uuid,
  p_metadata      jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Lista actualizada de acciones permitidas vía RPC desde el cliente.
  -- Las mutaciones (INSERT/UPDATE/DELETE) las capturan los triggers,
  -- no esta función.
  IF p_action NOT IN ('VIEW', 'EXPORT', 'PRINT', 'RESTRICTION_BLOCKED') THEN
    RAISE EXCEPTION 'Acción no permitida en insert_audit_log: %', p_action;
  END IF;

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (auth.uid(), p_clinic_id, p_action, p_target_table, p_target_id, p_metadata);
END;
$$;

COMMENT ON FUNCTION public.insert_audit_log(uuid, text, text, uuid, jsonb) IS
  'Inserta una fila en audit_logs desde el cliente. Acciones permitidas: '
  'VIEW, EXPORT, PRINT, RESTRICTION_BLOCKED. Las mutaciones de tablas '
  'auditadas (INSERT/UPDATE/DELETE) las capturan triggers automáticos. '
  'SECURITY DEFINER porque audit_logs no tiene policy INSERT para authenticated.';
