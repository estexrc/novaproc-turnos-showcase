-- Migration: 20260603120400_FMR_05_appointments_vision_use_helper
-- Feature: F-MIGRATIONS-RECONCILE
-- Drift cubierto: "Vision multidisciplinaria de turnos" en appointments usa subquery inline en local vs función get_my_clinic_id() en remote
-- Origen verdad: remote
-- Idempotente: sí — DROP IF EXISTS antes del CREATE
-- Aplicación: pendiente (.9 local, .10 remote)

BEGIN;

-- En local esto cambia la lógica. Ver §2.4 CONTEXT.md
-- sobre get_my_clinic_id() — la policy ALL queda alineada con el resto que
-- también usa la función. Los pacientes siguen cubiertos por las policies
-- SELECT/INSERT/UPDATE específicas de paciente.
DROP POLICY IF EXISTS "Vision multidisciplinaria de turnos" ON appointments;

CREATE POLICY "Vision multidisciplinaria de turnos"
  ON appointments
  FOR ALL TO authenticated
  USING (clinic_id = get_my_clinic_id());

COMMIT;
