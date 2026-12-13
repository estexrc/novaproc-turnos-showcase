-- Migration: 20260603120200_FMR_03_appointments_date_not_past_check
-- Feature: F-MIGRATIONS-RECONCILE
-- Drift cubierto: CHECK constraint appointments_date_not_past (existe en local, ausente en remote)
-- Origen verdad: local (evidencia: categorized/constraints-local.csv, audit .1)
-- Idempotente: sí — DO $$ IF NOT EXISTS evita duplicado en segundo run
-- Aplicación: pendiente (.4)
--
-- NOTA: constraint creado con NOT VALID → no valida las 30 filas históricas existentes en remote
-- (audit .2 contó 30 appointments con appointment_date en el pasado).
-- Un futuro VALIDATE CONSTRAINT requerirá resolver o archivar esas filas primero.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE n.nspname = 'public'
      AND c.conname  = 'appointments_date_not_past'
  ) THEN
    ALTER TABLE appointments
      ADD CONSTRAINT appointments_date_not_past
      CHECK (appointment_date >= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)
      NOT VALID;
  END IF;
END
$$;

COMMIT;
