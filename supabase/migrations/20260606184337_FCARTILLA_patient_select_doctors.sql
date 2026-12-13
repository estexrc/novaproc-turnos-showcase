BEGIN;

-- ============================================================
-- F-HOTFIX-CARTILLA — Bug #25: restaurar cartilla de médicos para el paciente.
-- Regresión de F-RLS-PATIENT-SCOPING (omitió la rama de paciente en profiles).
-- Función SECURITY DEFINER que encapsula el chequeo → evita la recursión de una
-- policy auto-referencial sobre profiles, y blinda el gate de rol adentro
-- (no reabre Bug #22). ADITIVA.
-- ============================================================

CREATE OR REPLACE FUNCTION public.patient_can_view_doctor_profile(p_clinic_id uuid, p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_role IN ('MEDICO','OWNER')
    AND p_clinic_id IN (
      SELECT clinic_id FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    );
$$;

REVOKE ALL     ON FUNCTION public.patient_can_view_doctor_profile(uuid, text) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.patient_can_view_doctor_profile(uuid, text) TO authenticated;
GRANT  EXECUTE ON FUNCTION public.patient_can_view_doctor_profile(uuid, text) TO service_role;

DROP POLICY IF EXISTS profiles_select_patient ON public.profiles;
CREATE POLICY profiles_select_patient ON public.profiles
FOR SELECT
USING ( public.patient_can_view_doctor_profile(clinic_id, role) );

COMMIT;
