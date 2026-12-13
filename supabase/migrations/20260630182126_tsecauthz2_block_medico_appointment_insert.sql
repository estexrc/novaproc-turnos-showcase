-- T-SEC-AUTHZ-2.1 — Veto de INSERT en appointments para el rol MEDICO.
-- Expand-only: agrega UNA policy RESTRICTIVE FOR INSERT; no toca policies existentes.
-- Las permissive se combinan con OR; esta restrictive se combina con AND (veto).
-- OWNER (rol 'OWNER') y PACIENTE no quedan afectados (IS DISTINCT FROM 'MEDICO' = true).
CREATE POLICY "Médicos no pueden agendar turnos"
  ON public.appointments
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (get_my_role() IS DISTINCT FROM 'MEDICO');
