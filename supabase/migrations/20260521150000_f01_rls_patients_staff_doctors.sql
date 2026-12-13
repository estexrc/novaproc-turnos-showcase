-- Migración F01.3b — RLS de patients, staff, doctors + cleanup profiles
-- Fecha: 2026-05-22
-- Refactor de profiles: separación en patients/staff, doctors con PK compartida.
-- Crea 3 helpers (is_staff_of_clinic, is_admin_or_owner_of_clinic, is_doctor_of_clinic),
-- recrea RLS sobre las 3 tablas afectadas y dropea una UPDATE policy duplicada en profiles.

-- ─────────────────────────────────────────────────────────────────────────────
-- GUARDS PRE
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'patients') THEN
    RAISE EXCEPTION 'F01.3b PRE-GUARD: tabla public.patients no existe';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'staff') THEN
    RAISE EXCEPTION 'F01.3b PRE-GUARD: tabla public.staff no existe';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'doctors') THEN
    RAISE EXCEPTION 'F01.3b PRE-GUARD: tabla public.doctors no existe';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'get_my_clinic_id') THEN
    RAISE EXCEPTION 'F01.3b PRE-GUARD: función get_my_clinic_id() no existe';
  END IF;
END;
$$;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) HELPERS
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.is_staff_of_clinic(p_clinic_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id = auth.uid() AND clinic_id = p_clinic_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_owner_of_clinic(p_clinic_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.staff s
    JOIN public.profiles p ON p.id = s.id
    WHERE s.id = auth.uid()
      AND s.clinic_id = p_clinic_id
      AND p.role IN ('ADMIN', 'OWNER')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_doctor_of_clinic(p_clinic_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.doctors d
    JOIN public.profiles p ON p.id = d.id
    WHERE d.id = auth.uid()
      AND d.clinic_id = p_clinic_id
      AND p.role IN ('MEDICO', 'OWNER')
  );
$$;

COMMENT ON FUNCTION public.is_staff_of_clinic(uuid) IS 'F01.3b: true si auth.uid() es staff de la clínica dada.';
COMMENT ON FUNCTION public.is_admin_or_owner_of_clinic(uuid) IS 'F01.3b: true si auth.uid() es ADMIN u OWNER de la clínica dada.';
COMMENT ON FUNCTION public.is_doctor_of_clinic(uuid) IS 'F01.3b: true si auth.uid() es MEDICO u OWNER en doctors de la clínica dada.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) DROP POLICIES VIEJAS
-- ─────────────────────────────────────────────────────────────────────────────

-- doctors: reemplazar todas las policies existentes
DROP POLICY IF EXISTS "Admins pueden gestionar doctors"          ON public.doctors;
DROP POLICY IF EXISTS "Admins pueden gestionar la tabla doctors" ON public.doctors;
DROP POLICY IF EXISTS "Admins ven sus propios doctores"          ON public.doctors;
DROP POLICY IF EXISTS "Superadmin gestiona todos los doctores"   ON public.doctors;
DROP POLICY IF EXISTS "Todos pueden ver doctores"                ON public.doctors;
DROP POLICY IF EXISTS "Todos pueden ver info clinica de medicos" ON public.doctors;

-- patients: sin policies previas (tabla nueva), nada que dropear

-- staff: sin policies previas (tabla nueva), nada que dropear

-- profiles: solo la duplicada
DROP POLICY IF EXISTS "Edicion de perfil propio" ON public.profiles;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) HABILITAR RLS (idempotente)
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors  ENABLE ROW LEVEL SECURITY;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) POLICIES — TABLA `patients`
-- ─────────────────────────────────────────────────────────────────────────────

-- a) SELECT: paciente propio, staff de la clínica, doctor de la clínica, o superadmin
DROP POLICY IF EXISTS patients_select_own_or_clinic ON public.patients;
CREATE POLICY patients_select_own_or_clinic ON public.patients
  FOR SELECT TO authenticated
  USING (
    id IN (SELECT p.id FROM public.profiles p WHERE p.user_id = auth.uid())
    OR public.is_staff_of_clinic(clinic_id)
    OR public.is_doctor_of_clinic(clinic_id)
    OR public.is_superadmin()
  );

-- b) UPDATE: paciente propio (cualquier campo de su fila)
DROP POLICY IF EXISTS patients_update_own ON public.patients;
CREATE POLICY patients_update_own ON public.patients
  FOR UPDATE TO authenticated
  USING (id IN (SELECT p.id FROM public.profiles p WHERE p.user_id = auth.uid()))
  WITH CHECK (id IN (SELECT p.id FROM public.profiles p WHERE p.user_id = auth.uid()));

-- c) ALL: staff de la misma clínica (SELECT/INSERT/UPDATE/DELETE)
-- NOTA: la policy OR de SELECT deja también acceso SELECT a staff; esta policy suma INSERT/UPDATE/DELETE.
-- DELETE solo por staff es paridad con el comportamiento anterior de profiles.
DROP POLICY IF EXISTS patients_all_staff ON public.patients;
CREATE POLICY patients_all_staff ON public.patients
  FOR ALL TO authenticated
  USING (public.is_staff_of_clinic(clinic_id))
  WITH CHECK (public.is_staff_of_clinic(clinic_id));

COMMENT ON POLICY patients_select_own_or_clinic ON public.patients IS 'F01.3b: paciente propio + staff/doctor de la clínica + superadmin.';
COMMENT ON POLICY patients_update_own           ON public.patients IS 'F01.3b: paciente puede editar su propia fila.';
COMMENT ON POLICY patients_all_staff            ON public.patients IS 'F01.3b: staff de la clínica tiene acceso total.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) POLICIES — TABLA `staff`
-- ─────────────────────────────────────────────────────────────────────────────

-- a) SELECT: misma clínica O propia fila O superadmin
DROP POLICY IF EXISTS staff_select_same_clinic ON public.staff;
CREATE POLICY staff_select_same_clinic ON public.staff
  FOR SELECT TO authenticated
  USING (
    public.is_staff_of_clinic(clinic_id)
    OR id = auth.uid()
    OR public.is_superadmin()
  );

-- b) ALL: ADMIN u OWNER de la misma clínica, o superadmin
DROP POLICY IF EXISTS staff_all_admin_or_owner ON public.staff;
CREATE POLICY staff_all_admin_or_owner ON public.staff
  FOR ALL TO authenticated
  USING (public.is_admin_or_owner_of_clinic(clinic_id) OR public.is_superadmin())
  WITH CHECK (public.is_admin_or_owner_of_clinic(clinic_id) OR public.is_superadmin());

COMMENT ON POLICY staff_select_same_clinic  ON public.staff IS 'F01.3b: SELECT entre staff de la misma clínica + propia fila + superadmin.';
COMMENT ON POLICY staff_all_admin_or_owner  ON public.staff IS 'F01.3b: ALL solo ADMIN/OWNER de la clínica + superadmin.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) POLICIES — TABLA `doctors`
-- ─────────────────────────────────────────────────────────────────────────────

-- a) SELECT abierto a todos los autenticados (portal paciente lista médicos)
DROP POLICY IF EXISTS doctors_select_authenticated ON public.doctors;
CREATE POLICY doctors_select_authenticated ON public.doctors
  FOR SELECT TO authenticated
  USING (true);

-- b) ALL: ADMIN u OWNER de la misma clínica, o superadmin
DROP POLICY IF EXISTS doctors_all_admin_or_owner ON public.doctors;
CREATE POLICY doctors_all_admin_or_owner ON public.doctors
  FOR ALL TO authenticated
  USING (public.is_admin_or_owner_of_clinic(clinic_id) OR public.is_superadmin())
  WITH CHECK (public.is_admin_or_owner_of_clinic(clinic_id) OR public.is_superadmin());

-- c) UPDATE: el propio médico/owner sobre su ficha
DROP POLICY IF EXISTS doctors_update_own ON public.doctors;
CREATE POLICY doctors_update_own ON public.doctors
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

COMMENT ON POLICY doctors_select_authenticated ON public.doctors IS 'F01.3b: SELECT abierto a authenticated (portal paciente).';
COMMENT ON POLICY doctors_all_admin_or_owner   ON public.doctors IS 'F01.3b: ALL solo ADMIN/OWNER de la clínica + superadmin.';
COMMENT ON POLICY doctors_update_own           ON public.doctors IS 'F01.3b: médico/owner puede editar su propia ficha.';

-- ─────────────────────────────────────────────────────────────────────────────
-- GUARDS POST
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_count int;
BEGIN
  -- helpers existen
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'is_staff_of_clinic') THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: is_staff_of_clinic() no fue creada';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'is_admin_or_owner_of_clinic') THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: is_admin_or_owner_of_clinic() no fue creada';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'is_doctor_of_clinic') THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: is_doctor_of_clinic() no fue creada';
  END IF;

  -- patients tiene exactamente 3 policies
  SELECT count(*) INTO v_count
  FROM pg_policy
  WHERE polrelid = 'public.patients'::regclass;
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: patients debe tener 3 policies, tiene %', v_count;
  END IF;

  -- staff tiene exactamente 2 policies
  SELECT count(*) INTO v_count
  FROM pg_policy
  WHERE polrelid = 'public.staff'::regclass;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: staff debe tener 2 policies, tiene %', v_count;
  END IF;

  -- doctors tiene exactamente 3 policies
  SELECT count(*) INTO v_count
  FROM pg_policy
  WHERE polrelid = 'public.doctors'::regclass;
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: doctors debe tener 3 policies, tiene %', v_count;
  END IF;

  -- profiles NO tiene "Edicion de perfil propio"
  IF EXISTS (
    SELECT 1 FROM pg_policy
    WHERE polrelid = 'public.profiles'::regclass
      AND polname = 'Edicion de perfil propio'
  ) THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: "Edicion de perfil propio" sigue existiendo en profiles';
  END IF;

  -- profiles SÍ tiene "Los usuarios pueden editar su propio perfil"
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy
    WHERE polrelid = 'public.profiles'::regclass
      AND polname = 'Los usuarios pueden editar su propio perfil'
  ) THEN
    RAISE EXCEPTION 'F01.3b POST-GUARD: "Los usuarios pueden editar su propio perfil" fue removida de profiles — no debería haber sido tocada';
  END IF;
END;
$$;

COMMIT;
