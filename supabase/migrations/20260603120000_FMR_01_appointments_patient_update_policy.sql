-- Migration: 20260603120000_FMR_01_appointments_patient_update_policy
-- Feature: F-MIGRATIONS-RECONCILE
-- Drift cubierto: policy UPDATE de appointments para pacientes (solo en local, ausente en remote)
-- Origen verdad: local (evidencia: categorized/policies-local.csv, audit .1)
-- Idempotente: sí — DROP IF EXISTS antes del CREATE
-- Aplicación: pendiente (.4)

BEGIN;

-- Permite a pacientes actualizar sus propios turnos via join profiles → auth.uid().
-- Predicado extraído de policies-local.csv (audit .1, confirmado en policies-drift-detail.md).
-- WITH CHECK vacío: USING actúa como check implícito en UPDATE (comportamiento Postgres estándar).
DROP POLICY IF EXISTS "Pacientes pueden actualizar sus propios turnos" ON appointments;

CREATE POLICY "Pacientes pueden actualizar sus propios turnos"
  ON appointments
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = appointments.patient_id
        AND profiles.user_id = auth.uid()
    )
  );

COMMIT;
