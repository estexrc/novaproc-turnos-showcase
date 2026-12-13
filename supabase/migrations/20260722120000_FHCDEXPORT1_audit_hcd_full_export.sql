-- =====================================================================
-- F-HCD-EXPORT.1 — export completo de la Historia Clínica Digital de un
-- paciente en un solo PDF (derecho a copia, Ley 26.529 art. 14).
-- =====================================================================
-- Insumo: docs/audits/AUDIT-F-HCD-EXPORT-as-is.md (AS-IS, read-only,
--   2026-07-22) + decisiones D1-D8 del Arquitecto.
--
-- D7: acción de auditoría dedicada 'HCD_FULL_EXPORT' (en vez de reusar el
--   'EXPORT' genérico de los 3 generadores puntuales) + metadata adicional
--   'sections'/'record_counts' para poder reportar qué secciones trajo el
--   export y cuántos registros de cada una, sin exponer contenido clínico
--   (ambas claves son listas de nombres de sección / conteos enteros —
--   nunca texto libre ni valores PHI).
--
-- Única función tocada: insert_audit_log() — CREATE OR REPLACE partiendo
--   del cuerpo íntegro vigente (20260722100000_FHCDDOCS1, verificado que
--   ninguna migración posterior la redefine — 20260722110000_FHOTFIXHCDDOCS1
--   solo tocó handle_audit_log() y enforce_clinical_document_immutability(),
--   no esta función). Dos cambios reales, nada más:
--     1) 'HCD_FULL_EXPORT' se suma al enum de acciones permitidas.
--     2) 'sections' y 'record_counts' se suman a v_metadata_whitelist.
--   handle_audit_log() NO se toca (no aplica: el export no es un INSERT/
--   UPDATE/DELETE sobre una tabla auditada por trigger, es un evento
--   reportado explícitamente por el cliente vía RPC).
-- =====================================================================

BEGIN;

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
DECLARE
  v_metadata_whitelist TEXT[] := ARRAY['patient_id', 'appointment_id', 'document_id', 'document_type', 'sections', 'record_counts'];
  v_metadata_filtered  JSONB;
BEGIN
  -- Lista actualizada de acciones permitidas vía RPC desde el cliente.
  -- Las mutaciones (INSERT/UPDATE/DELETE) las capturan los triggers,
  -- no esta función.
  IF p_action NOT IN ('VIEW', 'EXPORT', 'PRINT', 'RESTRICTION_BLOCKED', 'DOCUMENT_ISSUED', 'DOCUMENT_ANNULLED', 'HCD_FULL_EXPORT') THEN
    RAISE EXCEPTION 'Acción no permitida en insert_audit_log: %', p_action;
  END IF;

  -- D8: whitelist server-side de p_metadata — claves no listadas se
  -- descartan (fail-closed, mismo criterio que handle_audit_log), sin
  -- rechazar la llamada completa.
  SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
    INTO v_metadata_filtered
    FROM jsonb_each(COALESCE(p_metadata, '{}'::jsonb)) AS kv(key, value)
    WHERE kv.key = ANY(v_metadata_whitelist);

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (auth.uid(), p_clinic_id, p_action, p_target_table, p_target_id, v_metadata_filtered);
END;
$$;

COMMENT ON FUNCTION public.insert_audit_log(uuid, text, text, uuid, jsonb) IS
  'Inserta una fila en audit_logs desde el cliente. Acciones permitidas: '
  'VIEW, EXPORT, PRINT, RESTRICTION_BLOCKED, DOCUMENT_ISSUED, DOCUMENT_ANNULLED, '
  'HCD_FULL_EXPORT (F-HCD-EXPORT.1, D7). p_metadata pasa por whitelist '
  'server-side (D8): solo patient_id/appointment_id/document_id/'
  'document_type/sections/record_counts sobreviven, cualquier otra clave se '
  'descarta silenciosamente — nunca texto libre/PHI. Las mutaciones de '
  'tablas auditadas (INSERT/UPDATE/DELETE) las capturan triggers '
  'automáticos. SECURITY DEFINER porque audit_logs no tiene policy INSERT '
  'para authenticated.';

COMMIT;
