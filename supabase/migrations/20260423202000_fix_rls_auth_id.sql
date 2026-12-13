-- Fix RLS policies to use user_id for auth.uid() comparisons
-- This resolves the 403 errors when patients try to book and the 'Patient not found' errors in some views.

-- 1. Fix APPOINTMENTS policies
DROP POLICY IF EXISTS "Pacientes pueden insertar sus turnos" ON appointments;
DROP POLICY IF EXISTS "Patients can insert their own appointments" ON appointments;
DROP POLICY IF EXISTS "Los pacientes solo ven sus propios turnos" ON appointments;
DROP POLICY IF EXISTS "Pacientes ven sus propios turnos" ON appointments;
DROP POLICY IF EXISTS "Patients can read their own appointments" ON appointments;
DROP POLICY IF EXISTS "Patients can update their own appointments" ON appointments;
DROP POLICY IF EXISTS "Vision multidisciplinaria de turnos" ON appointments;

-- New insertion policy for patients: compares auth.uid() with the user_id of the profile record
CREATE POLICY "Pacientes pueden insertar sus turnos" ON appointments
FOR INSERT WITH CHECK (
  EXISTS (
    SELECT 1 FROM profiles 
    WHERE profiles.id = appointments.patient_id 
    AND profiles.user_id = auth.uid()
  )
);

-- New select policy for patients
DROP POLICY IF EXISTS "Pacientes pueden ver sus propios turnos" ON appointments;
CREATE POLICY "Pacientes pueden ver sus propios turnos" ON appointments
FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM profiles 
    WHERE profiles.id = appointments.patient_id 
    AND profiles.user_id = auth.uid()
  )
);

-- New update policy for patients
CREATE POLICY "Pacientes pueden actualizar sus propios turnos" ON appointments
FOR UPDATE USING (
  EXISTS (
    SELECT 1 FROM profiles 
    WHERE profiles.id = appointments.patient_id 
    AND profiles.user_id = auth.uid()
  )
);

-- Fix Vision Multidisciplinaria: Use user_id instead of id for the current user
CREATE POLICY "Vision multidisciplinaria de turnos" ON appointments
FOR ALL USING (
  clinic_id = (SELECT clinic_id FROM profiles WHERE user_id = auth.uid() OR id = auth.uid() LIMIT 1)
);

-- 2. Fix PROFILES policies
DROP POLICY IF EXISTS "Edicion de perfil propio" ON profiles;
DROP POLICY IF EXISTS "Los usuarios pueden editar su propio perfil" ON profiles;
DROP POLICY IF EXISTS "SELECT profiles" ON profiles;

CREATE POLICY "Los usuarios pueden ver perfiles" ON profiles
FOR SELECT USING (
  user_id = auth.uid() OR 
  id = auth.uid() OR 
  is_superadmin() OR 
  (
    clinic_id = get_my_clinic_id() AND 
    (get_my_role() IN ('ADMIN', 'RECEPCIONISTA', 'MEDICO') OR role = 'MEDICO')
  )
);

CREATE POLICY "Los usuarios pueden editar su propio perfil" ON profiles
FOR UPDATE USING (
  user_id = auth.uid() OR id = auth.uid()
) WITH CHECK (
  user_id = auth.uid() OR id = auth.uid()
);

-- 3. Ensure get_my_clinic_id and get_my_role are robust (re-create just in case)
CREATE OR REPLACE FUNCTION public.get_my_clinic_id()
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  SELECT clinic_id FROM public.profiles WHERE user_id = auth.uid() OR id = auth.uid() LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_role()
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  SELECT role FROM public.profiles WHERE user_id = auth.uid() OR id = auth.uid() LIMIT 1;
$function$;
