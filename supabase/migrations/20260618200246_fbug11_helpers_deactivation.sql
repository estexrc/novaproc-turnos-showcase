BEGIN;

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT role FROM public.profiles
  WHERE id = auth.uid() AND deactivated_at IS NULL
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT role FROM public.profiles
  WHERE id = auth.uid() AND deactivated_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION public.get_staff_clinic_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT clinic_id FROM public.profiles
  WHERE id = auth.uid() AND role <> 'PACIENTE' AND deactivated_at IS NULL
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'superadmin' AND deactivated_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_owner_of_clinic(p_clinic_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff s
    JOIN public.profiles p ON p.id = s.id
    WHERE s.id = auth.uid() AND s.clinic_id = p_clinic_id
      AND p.role IN ('ADMIN','OWNER') AND p.deactivated_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public.is_doctor_of_clinic(p_clinic_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.doctors d
    JOIN public.profiles p ON p.id = d.id
    WHERE d.id = auth.uid() AND d.clinic_id = p_clinic_id
      AND p.role IN ('MEDICO','OWNER') AND p.deactivated_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public.is_staff_of_clinic(p_clinic_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff s
    JOIN public.profiles p ON p.id = s.id
    WHERE s.id = auth.uid() AND s.clinic_id = p_clinic_id
      AND p.deactivated_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public.patient_can_view_doctor_profile(p_clinic_id uuid, p_role text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_role IN ('MEDICO','OWNER')
    AND p_clinic_id IN (
      SELECT clinic_id FROM public.profiles
      WHERE (user_id = auth.uid() OR id = auth.uid())
        AND deactivated_at IS NULL
    );
$$;

COMMIT;
