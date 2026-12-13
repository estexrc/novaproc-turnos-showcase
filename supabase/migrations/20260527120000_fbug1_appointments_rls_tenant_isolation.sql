-- F-BUG1.2 — Corrección de RLS en appointments para aislamiento por clínica.
-- Elimina la policy USING(true) que permitía lectura cross-tenant.
-- Reescribe la policy de admins para incluir clinic_id.
-- Reescribe la policy de médicos para usar PK-sharing post-F01.
-- Simplifica la policy de pacientes eliminando OR redundante post-F01.

BEGIN;

-- 1. DROP de la policy permisiva
DROP POLICY IF EXISTS "Authenticated users can read all appointments for slot filtering"
  ON public.appointments;

-- 2. REWRITE policy de admins: agregar tenant filter
DROP POLICY IF EXISTS "Admins ven todos los turnos" ON public.appointments;
CREATE POLICY "Admins ven todos los turnos"
  ON public.appointments
  FOR ALL
  TO authenticated
  USING (
    get_my_role() = ANY(ARRAY['ADMIN', 'OWNER'])
    AND clinic_id = get_my_clinic_id()
  )
  WITH CHECK (
    get_my_role() = ANY(ARRAY['ADMIN', 'OWNER'])
    AND clinic_id = get_my_clinic_id()
  );

-- 3. REWRITE policy de médicos: PK-sharing post-F01
DROP POLICY IF EXISTS "Los médicos ven todos sus turnos asignados" ON public.appointments;
CREATE POLICY "Los médicos ven todos sus turnos asignados"
  ON public.appointments
  FOR ALL
  TO authenticated
  USING (doctor_id = auth.uid())
  WITH CHECK (doctor_id = auth.uid());

-- 4. SIMPLIFY policy de pacientes: eliminar OR redundante
DROP POLICY IF EXISTS "Pacientes pueden ver sus propios turnos" ON public.appointments;
CREATE POLICY "Pacientes pueden ver sus propios turnos"
  ON public.appointments
  FOR SELECT
  TO authenticated
  USING (
    patient_id IN (SELECT id FROM public.profiles WHERE user_id = auth.uid())
  );

COMMIT;
