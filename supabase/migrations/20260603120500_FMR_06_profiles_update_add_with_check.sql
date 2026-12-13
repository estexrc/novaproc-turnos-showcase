-- Migration: 20260603120500_FMR_06_profiles_update_add_with_check
-- Feature: F-MIGRATIONS-RECONCILE
-- Drift cubierto: "Los usuarios pueden editar su propio perfil" en profiles tiene with_check en local, ausente en remote
-- Origen verdad: local
-- Idempotente: sí — DROP IF EXISTS antes del CREATE
-- Aplicación: pendiente (.9 local, .10 remote)

BEGIN;

-- Agrega with_check faltante en remote. Sin él, un
-- UPDATE válido por USING podría modificar id/user_id violando ownership.
-- Bloqueo a nivel DB del secuestro de perfil teórico.
DROP POLICY IF EXISTS "Los usuarios pueden editar su propio perfil" ON profiles;

CREATE POLICY "Los usuarios pueden editar su propio perfil"
  ON profiles
  FOR UPDATE TO authenticated
  USING ((user_id = auth.uid()) OR (id = auth.uid()))
  WITH CHECK ((user_id = auth.uid()) OR (id = auth.uid()));

COMMIT;
