-- F-PSVC.5 — Saneamiento final del modelo patients
-- Drop columnas legacy:
--   coverage      → redundante con obra_social (0 drift confirmado)
--   medical_notes → huérfano (sin uso productivo, 100% vacío)
-- Reescribir RPC create_patient sin esas 2 columnas en el INSERT.
-- Referencia: docs/features/F-Patient_Service-Capa_Canonica.md

BEGIN;

-- 1. Backfill defensivo (no-op funcional al momento de la migración).
--    Cubre el window entre verificación y DROP.
UPDATE patients
SET obra_social = COALESCE(obra_social, coverage)
WHERE obra_social IS NULL AND coverage IS NOT NULL;

-- 2. Drop columnas legacy. CASCADE no se usa intencionalmente —
--    si hay dependencias (vistas, FKs, RPCs), preferimos enterarnos
--    explícitamente.
ALTER TABLE patients DROP COLUMN IF EXISTS coverage;
ALTER TABLE patients DROP COLUMN IF EXISTS medical_notes;

-- 3. Reescribir RPC create_patient.
--    Signature IDÉNTICA a la versión actual. Body IDÉNTICO salvo:
--    se removieron las 2 líneas de coverage y medical_notes del
--    INSERT INTO patients (tanto en columnas como en VALUES).
--    Todo lo demás (validaciones, soft duplicate check Bug #5,
--    SECURITY DEFINER, search_path) se preserva exactamente.

CREATE OR REPLACE FUNCTION public.create_patient(p_profile_data jsonb, p_patient_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

COMMIT;
