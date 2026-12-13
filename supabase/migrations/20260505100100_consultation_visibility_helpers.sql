-- ============================================================================
-- Migración: Funciones helper RLS para restricción de visibilidad
-- Fecha: 2026-05-05
-- Tarea: 2 de 11 del plan "Restricción de visibilidad en consultas"
--
-- Cambios:
--   1. CREATE OR REPLACE FUNCTION has_clinical_role()
--   2. CREATE OR REPLACE FUNCTION has_admin_role()
--   3. CREATE OR REPLACE FUNCTION is_consultation_author(uuid)
--
-- NO toca:
--   - Funciones helper existentes (get_my_role, get_my_clinic_id, is_superadmin).
--   - Policies de RLS (eso es Tarea 3).
--   - Tablas ni datos.
--
-- Nota:
--   El rol 'OWNER' aún no existe en datos reales. Las funciones lo aceptan
--   preventivamente para que las policies de Tarea 3 funcionen sin retrabajo
--   cuando aparezca el primer usuario OWNER.
-- ============================================================================

-- 1. has_clinical_role() ------------------------------------------------------
--    True si el usuario actual tiene rol clínico (puede ejercer como médico).

CREATE OR REPLACE FUNCTION has_clinical_role()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM profiles
     WHERE id = auth.uid()
       AND role IN ('MEDICO', 'OWNER', 'superadmin')
  );
$$;

COMMENT ON FUNCTION has_clinical_role() IS
  'Helper RLS: true si el usuario actual tiene rol clínico (MEDICO, OWNER, superadmin). '
  'Usado en policies que filtran acceso a HCD.';

-- 2. has_admin_role() ---------------------------------------------------------
--    True si el usuario actual tiene rol administrativo de clínica.

CREATE OR REPLACE FUNCTION has_admin_role()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM profiles
     WHERE id = auth.uid()
       AND role IN ('ADMIN', 'OWNER', 'superadmin')
  );
$$;

COMMENT ON FUNCTION has_admin_role() IS
  'Helper RLS: true si el usuario actual tiene rol administrativo (ADMIN, OWNER, superadmin). '
  'Usado en policies de gestión de clínica. NO da acceso a HCD per se.';

-- 3. is_consultation_author(uuid) --------------------------------------------
--    True si el usuario actual es el médico autor de la consulta indicada.

CREATE OR REPLACE FUNCTION is_consultation_author(p_consultation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM consultations c
      JOIN doctors d ON d.id = c.doctor_id
     WHERE c.id = p_consultation_id
       AND d.user_id = auth.uid()
  );
$$;

COMMENT ON FUNCTION is_consultation_author(uuid) IS
  'Helper RLS: true si el usuario actual es el médico autor de la consulta indicada '
  '(vía doctors.user_id = auth.uid()). Cubre tanto MEDICO como OWNER porque ambos '
  'tienen fila en doctors. Usado en policies de SELECT y UPDATE de consultations.';
