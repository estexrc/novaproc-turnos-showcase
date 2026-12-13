-- Migración F01.4 — RPCs SECURITY DEFINER para crear pacientes, staff y médicos
-- Fecha: 2026-05-22
-- Branch: feat/F01-refactor-profiles
-- Crea 3 RPCs atómicas que son el único punto de entrada desde el frontend
-- para insertar filas en patients/staff/doctors junto con su profile correspondiente.
-- El sistema de planes (límites por clínica) se difiere a F-PLANS — ver TODO(F-PLANS).

-- ─────────────────────────────────────────────────────────────────────────────
-- GUARDS PRE
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'profiles'
  ) THEN
    RAISE EXCEPTION 'F01.4 PRE-GUARD: tabla public.profiles no existe';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'patients'
  ) THEN
    RAISE EXCEPTION 'F01.4 PRE-GUARD: tabla public.patients no existe';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'staff'
  ) THEN
    RAISE EXCEPTION 'F01.4 PRE-GUARD: tabla public.staff no existe';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'doctors'
  ) THEN
    RAISE EXCEPTION 'F01.4 PRE-GUARD: tabla public.doctors no existe';
  END IF;
END;
$$;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) create_patient
--    Propósito: crear perfil + fila en patients de forma atómica.
--    Callers permitidos: superadmin, ADMIN, OWNER, RECEPCIONISTA.
--    Retorno: UUID del paciente (nuevo o existente si hay duplicado DNI+clínica).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_patient(
  p_profile_data jsonb,
  p_patient_data jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id     uuid;
  v_caller_role   text;
  v_caller_clinic uuid;
  v_target_clinic uuid;
  v_existing_id   uuid;
  v_new_id        uuid;
BEGIN
  -- 1. Verificar sesión activa
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'No autorizado: se requiere sesión activa.';
  END IF;

  -- 2. Obtener rol y clínica del caller desde profiles
  SELECT role, clinic_id
  INTO v_caller_role, v_caller_clinic
  FROM profiles
  WHERE id = v_caller_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No autorizado: el usuario no tiene perfil en el sistema.';
  END IF;

  -- 3. Validar permisos de rol
  IF v_caller_role NOT IN ('superadmin', 'ADMIN', 'OWNER', 'RECEPCIONISTA') THEN
    RAISE EXCEPTION 'No autorizado: el rol % no tiene permisos para crear pacientes.', v_caller_role;
  END IF;

  -- 4. Validar coincidencia de clínica (salvo superadmin que puede operar en cualquier clínica)
  v_target_clinic := (p_profile_data->>'clinic_id')::uuid;
  IF v_caller_role <> 'superadmin' AND v_caller_clinic <> v_target_clinic THEN
    RAISE EXCEPTION 'No autorizado: no podés crear pacientes en una clínica distinta a la tuya.';
  END IF;

  -- 5. Validar campos obligatorios del perfil
  IF trim(coalesce(p_profile_data->>'full_name', '')) = '' THEN
    RAISE EXCEPTION 'Datos inválidos: full_name es obligatorio.';
  END IF;
  IF trim(coalesce(p_profile_data->>'dni', '')) = '' THEN
    RAISE EXCEPTION 'Datos inválidos: dni es obligatorio.';
  END IF;
  IF trim(coalesce(p_profile_data->>'email', '')) = '' THEN
    RAISE EXCEPTION 'Datos inválidos: email es obligatorio.';
  END IF;
  IF v_target_clinic IS NULL THEN
    RAISE EXCEPTION 'Datos inválidos: clinic_id es obligatorio.';
  END IF;

  -- 6. Soft duplicate check: si ya existe PACIENTE con ese DNI en esa clínica, retornar id sin insertar.
  -- Bug #5: el filtro AND role = 'PACIENTE' es crítico — un admin con el mismo DNI no debe colisionar.
  SELECT id INTO v_existing_id
  FROM profiles
  WHERE dni      = p_profile_data->>'dni'
    AND role     = 'PACIENTE'
    AND clinic_id = v_target_clinic;

  IF v_existing_id IS NOT NULL THEN
    RETURN v_existing_id;
  END IF;

  -- TODO(F-PLANS): validar límite del plan para tipo='patients' antes del INSERT.

  -- 7. Crear nuevo paciente: profile + fila en patients en la misma transacción
  v_new_id := gen_random_uuid();

  -- role se fuerza a 'PACIENTE' sin importar lo que venga del frontend
  -- user_id queda NULL — se vincula cuando el paciente completa el VerificationGate
  INSERT INTO profiles (
    id,
    full_name,
    dni,
    email,
    role,
    clinic_id,
    phone,
    address,
    birth_date,
    biological_sex,
    gender,
    avatar_url,
    accepted_terms,
    user_id
  ) VALUES (
    v_new_id,
    p_profile_data->>'full_name',
    p_profile_data->>'dni',
    p_profile_data->>'email',
    'PACIENTE',
    v_target_clinic,
    nullif(trim(coalesce(p_profile_data->>'phone',         '')), ''),
    nullif(trim(coalesce(p_profile_data->>'address',       '')), ''),
    nullif(p_profile_data->>'birth_date',  '')::date,
    nullif(p_profile_data->>'biological_sex', ''),
    nullif(p_profile_data->>'gender',      ''),
    nullif(p_profile_data->>'avatar_url',  ''),
    false,
    NULL
  );

  INSERT INTO patients (
    id,
    nhc,
    emergency_contact,
    medical_notes,
    coverage,
    obra_social,
    numero_afiliado,
    plan_obra_social,
    ocupacion,
    invitation_status,
    invitation_sent_at,
    clinic_id
  ) VALUES (
    v_new_id,
    nullif(p_patient_data->>'nhc',               ''),
    nullif(p_patient_data->>'emergency_contact',  ''),
    nullif(p_patient_data->>'medical_notes',      ''),
    nullif(p_patient_data->>'coverage',           ''),
    nullif(p_patient_data->>'obra_social',        ''),
    nullif(p_patient_data->>'numero_afiliado',    ''),
    nullif(p_patient_data->>'plan_obra_social',   ''),
    nullif(p_patient_data->>'ocupacion',          ''),
    'pending',
    NULL,
    v_target_clinic
  );

  RETURN v_new_id;
END;
$$;

COMMENT ON FUNCTION public.create_patient(jsonb, jsonb) IS
  'F01.4: crea profile + fila en patients atómicamente. '
  'Callers: superadmin/ADMIN/OWNER/RECEPCIONISTA. '
  'Soft duplicate check por (dni, role=PACIENTE, clinic_id): retorna id existente sin error. '
  'role siempre se fuerza a PACIENTE; user_id queda NULL hasta el VerificationGate.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) create_staff_member
--    Propósito: vincular profile + crear fila en staff para un auth.user ya creado.
--    Callers permitidos: superadmin, ADMIN, OWNER.
--    Retorno: UUID del usuario (= auth.users.id = profiles.id).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_staff_member(
  p_profile_data jsonb,
  p_staff_data   jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id      uuid;
  v_caller_role    text;
  v_caller_clinic  uuid;
  v_target_clinic  uuid;
  v_staff_role     text;
  v_user_id        uuid;
  v_rows_inserted  int;
BEGIN
  -- 1. Verificar sesión activa
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'No autorizado: se requiere sesión activa.';
  END IF;

  -- 2. Obtener rol y clínica del caller desde profiles
  SELECT role, clinic_id
  INTO v_caller_role, v_caller_clinic
  FROM profiles
  WHERE id = v_caller_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No autorizado: el usuario no tiene perfil en el sistema.';
  END IF;

  -- 3. Validar permisos de rol
  IF v_caller_role NOT IN ('superadmin', 'ADMIN', 'OWNER') THEN
    RAISE EXCEPTION 'No autorizado: el rol % no tiene permisos para crear miembros de staff.', v_caller_role;
  END IF;

  -- 4. Validar coincidencia de clínica (salvo superadmin)
  v_target_clinic := (p_profile_data->>'clinic_id')::uuid;
  IF v_caller_role <> 'superadmin' AND v_caller_clinic <> v_target_clinic THEN
    RAISE EXCEPTION 'No autorizado: no podés crear staff en una clínica distinta a la tuya.';
  END IF;

  -- 5. Validar campos obligatorios del perfil
  IF trim(coalesce(p_profile_data->>'full_name', '')) = '' THEN
    RAISE EXCEPTION 'Datos inválidos: full_name es obligatorio.';
  END IF;
  IF trim(coalesce(p_profile_data->>'email', '')) = '' THEN
    RAISE EXCEPTION 'Datos inválidos: email es obligatorio.';
  END IF;
  IF v_target_clinic IS NULL THEN
    RAISE EXCEPTION 'Datos inválidos: clinic_id es obligatorio.';
  END IF;
  -- El user de Auth debe existir antes de llamar esta RPC (lo crea create-staff-user)
  IF (p_profile_data->>'user_id') IS NULL THEN
    RAISE EXCEPTION 'Datos inválidos: user_id es obligatorio. El usuario de Auth debe crearse antes vía la Edge Function create-staff-user.';
  END IF;

  -- 6. Validar rol de staff
  v_staff_role := p_staff_data->>'role';
  IF v_staff_role NOT IN ('ADMIN', 'OWNER', 'RECEPCIONISTA') THEN
    RAISE EXCEPTION 'Datos inválidos: el rol de staff "%" no es válido. Debe ser ADMIN, OWNER o RECEPCIONISTA.', v_staff_role;
  END IF;

  v_user_id := (p_profile_data->>'user_id')::uuid;

  -- TODO(F-PLANS): validar límite del plan para tipo='staff', sub_type=v_staff_role antes del INSERT en staff.

  -- 7. Crear o sincronizar profile
  -- ON CONFLICT DO NOTHING cubre el caso en que el trigger handle_new_user ya creó la fila.
  -- Si hubo conflicto (rows_inserted = 0), forzar UPDATE para asegurar consistencia con lo que el caller pidió.
  INSERT INTO profiles (
    id,
    user_id,
    full_name,
    email,
    role,
    clinic_id
  ) VALUES (
    v_user_id,
    v_user_id,
    p_profile_data->>'full_name',
    p_profile_data->>'email',
    v_staff_role,
    v_target_clinic
  )
  ON CONFLICT (id) DO NOTHING;

  GET DIAGNOSTICS v_rows_inserted = ROW_COUNT;

  IF v_rows_inserted = 0 THEN
    -- El trigger ya creó la fila; actualizar para que quede con los datos correctos
    UPDATE profiles
    SET
      full_name  = p_profile_data->>'full_name',
      role       = v_staff_role,
      clinic_id  = v_target_clinic,
      updated_at = now()
    WHERE id = v_user_id;
  END IF;

  -- 8. Crear fila en staff
  -- profiles.role y staff.role se mantienen sincronizados (ver sección 4.5 del diseño)
  INSERT INTO staff (id, role, clinic_id, hired_at)
  VALUES (
    v_user_id,
    v_staff_role,
    v_target_clinic,
    nullif(p_staff_data->>'hired_at', '')::date
  );

  RETURN v_user_id;
END;
$$;

COMMENT ON FUNCTION public.create_staff_member(jsonb, jsonb) IS
  'F01.4: vincula profile + crea fila en staff para un auth.user ya existente. '
  'Callers: superadmin/ADMIN/OWNER. '
  'El user de Auth debe ser creado antes por la Edge Function create-staff-user. '
  'profiles.role y staff.role se sincronizan al mismo valor (diseño §4.5).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) create_doctor_record
--    Propósito: vincular profile + crear fila en doctors para un auth.user ya creado.
--    Callers permitidos: superadmin, ADMIN, OWNER.
--    Retorno: UUID del usuario (= auth.users.id = profiles.id).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_doctor_record(
  p_profile_data jsonb,
  p_doctor_data  jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id      uuid;
  v_caller_role    text;
  v_caller_clinic  uuid;
  v_target_clinic  uuid;
  v_user_id        uuid;
  v_profile_role   text;
  v_rows_inserted  int;
BEGIN
  -- 1. Verificar sesión activa
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'No autorizado: se requiere sesión activa.';
  END IF;

  -- 2. Obtener rol y clínica del caller desde profiles
  SELECT role, clinic_id
  INTO v_caller_role, v_caller_clinic
  FROM profiles
  WHERE id = v_caller_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No autorizado: el usuario no tiene perfil en el sistema.';
  END IF;

  -- 3. Validar permisos de rol
  IF v_caller_role NOT IN ('superadmin', 'ADMIN', 'OWNER') THEN
    RAISE EXCEPTION 'No autorizado: el rol % no tiene permisos para crear fichas de médicos.', v_caller_role;
  END IF;

  -- 4. Validar coincidencia de clínica (salvo superadmin)
  v_target_clinic := (p_profile_data->>'clinic_id')::uuid;
  IF v_caller_role <> 'superadmin' AND v_caller_clinic <> v_target_clinic THEN
    RAISE EXCEPTION 'No autorizado: no podés crear médicos en una clínica distinta a la tuya.';
  END IF;

  -- 5. Validar campos obligatorios del perfil
  IF trim(coalesce(p_profile_data->>'full_name', '')) = '' THEN
    RAISE EXCEPTION 'Datos inválidos: full_name es obligatorio.';
  END IF;
  IF trim(coalesce(p_profile_data->>'email', '')) = '' THEN
    RAISE EXCEPTION 'Datos inválidos: email es obligatorio.';
  END IF;
  IF v_target_clinic IS NULL THEN
    RAISE EXCEPTION 'Datos inválidos: clinic_id es obligatorio.';
  END IF;
  -- El user de Auth debe existir antes de llamar esta RPC (lo crea create-staff-user)
  IF (p_profile_data->>'user_id') IS NULL THEN
    RAISE EXCEPTION 'Datos inválidos: user_id es obligatorio. El usuario de Auth debe crearse antes vía la Edge Function create-staff-user.';
  END IF;

  -- 6. Validar datos del médico
  IF length(trim(coalesce(p_doctor_data->>'specialty', ''))) < 2 THEN
    RAISE EXCEPTION 'Datos inválidos: specialty es obligatorio y debe tener al menos 2 caracteres.';
  END IF;

  v_user_id := (p_profile_data->>'user_id')::uuid;

  -- 7. Determinar rol del profile
  -- Caso "owner que atiende": si el caller pasa role='OWNER', el profile conserva OWNER.
  -- En cualquier otro caso el profile queda como MEDICO (diseño §4.6).
  IF p_profile_data->>'role' = 'OWNER' THEN
    v_profile_role := 'OWNER';
  ELSE
    v_profile_role := 'MEDICO';
  END IF;

  -- TODO(F-PLANS): validar límite del plan para tipo='doctors' antes del INSERT en doctors.

  -- 8. Crear o sincronizar profile (misma lógica que create_staff_member)
  INSERT INTO profiles (
    id,
    user_id,
    full_name,
    email,
    role,
    clinic_id
  ) VALUES (
    v_user_id,
    v_user_id,
    p_profile_data->>'full_name',
    p_profile_data->>'email',
    v_profile_role,
    v_target_clinic
  )
  ON CONFLICT (id) DO NOTHING;

  GET DIAGNOSTICS v_rows_inserted = ROW_COUNT;

  IF v_rows_inserted = 0 THEN
    UPDATE profiles
    SET
      full_name  = p_profile_data->>'full_name',
      role       = v_profile_role,
      clinic_id  = v_target_clinic,
      updated_at = now()
    WHERE id = v_user_id;
  END IF;

  -- 9. Crear fila en doctors
  INSERT INTO doctors (
    id,
    specialty,
    license_number,
    bio,
    hourly_rate,
    shift_duration,
    clinic_id
  ) VALUES (
    v_user_id,
    trim(p_doctor_data->>'specialty'),
    nullif(p_doctor_data->>'license_number', ''),
    nullif(p_doctor_data->>'bio',            ''),
    coalesce(nullif(p_doctor_data->>'hourly_rate',    '')::numeric,  0),
    coalesce(nullif(p_doctor_data->>'shift_duration', '')::integer, 30),
    v_target_clinic
  );

  RETURN v_user_id;
END;
$$;

COMMENT ON FUNCTION public.create_doctor_record(jsonb, jsonb) IS
  'F01.4: vincula profile + crea fila en doctors para un auth.user ya existente. '
  'Callers: superadmin/ADMIN/OWNER. '
  'El user de Auth debe ser creado antes por la Edge Function create-staff-user. '
  'Si p_profile_data->role = OWNER, el profile queda OWNER (caso owner que atiende, diseño §4.6).';

-- ─────────────────────────────────────────────────────────────────────────────
-- GUARDS POST
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_body text;
BEGIN
  -- Las 3 funciones deben existir
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_patient') THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: función create_patient() no fue creada';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_staff_member') THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: función create_staff_member() no fue creada';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_doctor_record') THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: función create_doctor_record() no fue creada';
  END IF;

  -- Las 3 deben tener SECURITY DEFINER
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_patient' AND prosecdef = true) THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: create_patient() no tiene SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_staff_member' AND prosecdef = true) THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: create_staff_member() no tiene SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_doctor_record' AND prosecdef = true) THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: create_doctor_record() no tiene SECURITY DEFINER';
  END IF;

  -- Las 3 deben contener el hook TODO(F-PLANS)
  SELECT pg_get_functiondef(oid) INTO v_body FROM pg_proc WHERE proname = 'create_patient';
  IF position('TODO(F-PLANS)' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: create_patient() no contiene TODO(F-PLANS)';
  END IF;

  SELECT pg_get_functiondef(oid) INTO v_body FROM pg_proc WHERE proname = 'create_staff_member';
  IF position('TODO(F-PLANS)' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: create_staff_member() no contiene TODO(F-PLANS)';
  END IF;

  SELECT pg_get_functiondef(oid) INTO v_body FROM pg_proc WHERE proname = 'create_doctor_record';
  IF position('TODO(F-PLANS)' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.4 POST-GUARD: create_doctor_record() no contiene TODO(F-PLANS)';
  END IF;
END;
$$;

COMMIT;
