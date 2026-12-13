-- =============================================================================
-- F-PERF-AUDIT — PERF.2 — RPC get_turnos_counts
-- Fecha: 2026-06-22
--
-- Resuelve ALTO-1: Pacientes.jsx traía TODOS los turnos de la clínica para
-- contar por paciente en cliente (reduce sobre el dataset completo).
--
-- Esta RPC hace el conteo server-side, acotado a un set de patient_ids (la
-- página visible) y aislado por clínica.
--
-- Seguridad (patrón de get_staff_clinic_id, FRLS.4):
--   - SECURITY DEFINER + search_path = '' (P2: nunca confiar en el search_path
--     del caller; referenciar todo con esquema explícito public.*).
--   - clinic_id se deriva SIEMPRE de public.get_staff_clinic_id() adentro de la
--     función; NUNCA se acepta por parámetro. Un paciente obtiene NULL y el
--     predicado clinic_id = NULL no matchea ninguna fila → 0 resultados.
--   - REVOKE a public/anon, GRANT solo a authenticated.
--
-- Clave de join (confirmada en PASO 0):
--   appointments.patient_id → profiles.id (FK appointments_patient_id_fkey),
--   y flattenPatient() devuelve profiles.id como `id` por paciente. Misma clave.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.get_turnos_counts(p_patient_ids uuid[])
 RETURNS TABLE (patient_id uuid, turnos_count bigint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT a.patient_id, count(*)::bigint
  FROM public.appointments a
  WHERE a.clinic_id = public.get_staff_clinic_id()
    AND a.patient_id = ANY(p_patient_ids)
  GROUP BY a.patient_id;
$function$;

REVOKE ALL ON FUNCTION public.get_turnos_counts(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_turnos_counts(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_turnos_counts(uuid[]) TO authenticated;

COMMIT;
