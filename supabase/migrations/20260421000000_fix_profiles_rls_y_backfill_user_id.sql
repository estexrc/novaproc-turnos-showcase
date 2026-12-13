-- =============================================================================
-- FIX: Restaurar política RLS de profiles y backfill de user_id para staff
-- Fecha: 2026-04-21
-- Problema:
--   1. La condición 'clinic_id = get_my_clinic_id()' fue eliminada de la política
--      SELECT de profiles, impidiendo que admin/médicos vean pacientes.
--   2. Todos los perfiles de staff tienen user_id = NULL porque el backfill
--      no se ejecutó cuando se agregó la columna.
-- =============================================================================

-- PASO 1: Restaurar la política RLS de SELECT en profiles
-- --------------------------------------------------------
DROP POLICY IF EXISTS "SELECT profiles" ON profiles;

CREATE POLICY "SELECT profiles" ON profiles
  FOR SELECT
  USING (
    (user_id = auth.uid()) OR
    (id = auth.uid()) OR
    is_superadmin() OR
    (clinic_id = get_my_clinic_id())
  );

-- PASO 2: Backfill de user_id para perfiles de staff existentes
-- Los perfiles de staff tienen profiles.id = auth.users.id (el trigger
-- los crea con el mismo UUID). Actualizamos user_id para que coincida.
-- Esto también permite que la query por user_id funcione para staff nuevo.
-- --------------------------------------------------------
UPDATE profiles
SET user_id = id
WHERE 
  user_id IS NULL AND
  role IN ('ADMIN', 'MEDICO', 'RECEPCIONISTA', 'superadmin') AND
  -- Solo actualizar si existe el usuario en auth.users
  id IN (SELECT id FROM auth.users);

-- Verificación post-migración
SELECT role, COUNT(*) as total, COUNT(user_id) as con_user_id
FROM profiles
GROUP BY role
ORDER BY role;
