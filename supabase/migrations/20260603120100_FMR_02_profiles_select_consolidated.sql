-- Migration: 20260603120100_FMR_02_profiles_select_consolidated
-- Feature: F-MIGRATIONS-RECONCILE
-- Drift cubierto: consolidar 2 policies SELECT legacy de profiles (solo en local) en la
--   versión canónica con OWNER (solo en remote, "SELECT profiles")
-- Origen verdad: remote (evidencia: categorized/policies-remote.csv, audit .1)
-- Idempotente: sí — tres DROP IF EXISTS cubren ambos lados del drift antes del CREATE
-- Aplicación: pendiente (.4)

BEGIN;

-- Eliminar policy compleja local sin OWNER (solo existe en local; no-op en remote).
DROP POLICY IF EXISTS "Los usuarios pueden ver perfiles" ON profiles;

-- Eliminar policy legacy simplificada local (solo existe en local; no-op en remote).
-- CAUTION: esta policy no filtra por clinic_id; su eliminación es intencionada.
DROP POLICY IF EXISTS "Los usuarios pueden ver su propio perfil y pacientes ver medico" ON profiles;

-- Eliminar policy canónica remota antes de recrearla (idempotencia bidireccional).
-- En remote: dropea la actual y la recrea idéntica.
-- En local (post-M2): no-op en segundo run.
DROP POLICY IF EXISTS "SELECT profiles" ON profiles;

-- Crear política consolidada con soporte OWNER.
-- Predicado extraído de policies-remote.csv (audit .1, confirmado en policies-drift-detail.md).
CREATE POLICY "SELECT profiles"
  ON profiles
  FOR SELECT
  USING (
    (user_id = auth.uid())
    OR (id = auth.uid())
    OR is_superadmin()
    OR (
      clinic_id = get_my_clinic_id()
      AND (
        get_my_role() = ANY(ARRAY['ADMIN', 'OWNER', 'RECEPCIONISTA', 'MEDICO'])
        OR role = ANY(ARRAY['MEDICO', 'OWNER'])
      )
    )
  );

COMMIT;
