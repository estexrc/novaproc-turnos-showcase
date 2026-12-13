-- AUDIT-EXT.1 — RLS hardening: doctors / medications / health_insurances
-- Cierra H2 (docs/audits/AUDIT-EXT-as-is.md): policies SELECT permisivas con
-- fuga cross-tenant. Reemplaza las permisivas por policies tenant-scoped
-- (staff) + rama paciente. Idempotente y transaccional.
--
-- Decisiones de pre-check (AUDIT-EXT.4.d + inventario pg_policies 2026-06-12):
--   * doctors: rama paciente usa patient_can_view_doctor_profile(clinic_id, role)
--     vía EXISTS sobre profiles (PK-sharing F01: doctors.id = profiles.id),
--     porque la firma real es (uuid, text), no (id).
--   * medications: la tabla tenía 3 policies permisivas (SELECT/INSERT/UPDATE con
--     auth.role()='authenticated') + una staff ALL correcta pre-existente
--     ("Vision multidisciplinaria de medicacion"). Se dropean las 3 permisivas
--     (cierra fuga de lectura y escritura), se conserva la staff ALL, NO se crea
--     medications_all_staff. medications_select_patient se agrega igual (defensiva).
--   * health_insurances: catálogo global sin clinic_id; predicado "perfil vinculado".
--
-- LOCAL-applied en F-HOTFIX-AUDIT-EXT; apply a remote en prompt posterior.

BEGIN;

-- ============================================================================
-- doctors — solo SELECT. Policies de escritura intactas:
--   doctors_all_admin_or_owner (ALL), doctors_update_own (UPDATE).
-- ============================================================================
DROP POLICY IF EXISTS doctors_select_authenticated ON public.doctors;

DROP POLICY IF EXISTS doctors_select_staff ON public.doctors;
CREATE POLICY doctors_select_staff ON public.doctors
  FOR SELECT TO authenticated
  USING (clinic_id = public.get_staff_clinic_id()
         OR public.is_superadmin());

DROP POLICY IF EXISTS doctors_select_patient ON public.doctors;
CREATE POLICY doctors_select_patient ON public.doctors
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles pr
    WHERE pr.id = doctors.id
      AND public.patient_can_view_doctor_profile(pr.clinic_id, pr.role)
  ));

-- ============================================================================
-- medications — drop de las 3 policies permisivas (SELECT/INSERT/UPDATE).
-- Se CONSERVA "Vision multidisciplinaria de medicacion" (ALL, staff-scoped).
-- ============================================================================
DROP POLICY IF EXISTS "Enable read access for authenticated users" ON public.medications;
DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public.medications;
DROP POLICY IF EXISTS "Enable update for authenticated users" ON public.medications;

DROP POLICY IF EXISTS medications_select_patient ON public.medications;
CREATE POLICY medications_select_patient ON public.medications
  FOR SELECT TO authenticated
  USING (patient_id IN (SELECT id FROM public.profiles WHERE user_id = auth.uid())
         OR patient_id = auth.uid());

-- ============================================================================
-- health_insurances — solo SELECT. No existen policies de escritura.
-- ============================================================================
DROP POLICY IF EXISTS "Allow authenticated read health_insurances" ON public.health_insurances;

DROP POLICY IF EXISTS health_insurances_select_linked ON public.health_insurances;
CREATE POLICY health_insurances_select_linked ON public.health_insurances
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() OR user_id = auth.uid()
  ));

COMMIT;
