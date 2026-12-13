-- TDINTAKE: create_patient devuelve jsonb {id, created} en vez de uuid pelado.
--
-- Contexto: en el alta interna de paciente (Pacientes.jsx), cuando el DNI ya
-- existía en la clínica, el soft-check de Bug #5 (§6 de la definición vigente,
-- 20260715030936_FCOBERTURAS1_doctor_health_insurances.sql L159-169) hacía
-- RETURN v_existing_id como uuid pelado — indistinguible del uuid del
-- paciente recién creado. El front trataba ambos casos como alta exitosa
-- ("Paciente registrado exitosamente"): FALSO ÉXITO, recepción creía haber
-- dado de alta un paciente nuevo cuando en realidad no se insertó nada.
--
-- Cambio quirúrgico: mismo cuerpo, misma validación de permisos/campos,
-- mismo INSERT, mismo SECURITY DEFINER/search_path — solo cambia el shape
-- de retorno:
--   - Alta nueva:       {id: v_new_id,      created: true}
--   - Soft-check (DNI ya existente, sin insertar): {id: v_existing_id, created: false}
--   - Carrera concurrente (23505 contra idx_profiles_clinic_dni_paciente_unique,
--     TD85 20260721120000_td85_profiles_unique_clinic_dni_paciente.sql):
--     se atrapa con EXCEPTION WHEN unique_violation y se resuelve con el
--     mismo SELECT del soft-check → {created: false}, igual que el caso
--     normal. Nunca se propaga el 23505 crudo al cliente.
--
-- No se toca registrar_paciente_autoservicio (auto-registro): ahí el
-- retorno neutro es anti-enumeración deliberado (Bug #32) y queda fuera de
-- este cambio.
--
-- CORRECCIÓN: Postgres no permite cambiar el tipo de retorno (uuid→jsonb)
-- vía CREATE OR REPLACE (42P13) — hace falta DROP + CREATE. Un DROP borra
-- el ACL, así que el REVOKE/GRANT de 20260619120000_FSECAUDIT4 (único que
-- toca los grants de esta función; ninguna migración posterior los vuelve
-- a tocar) se reaplica textual abajo. Sin este paso, la función recreada
-- quedaría con los default privileges del baseline
-- (00000000000000_baseline_pre_f01.sql L1564-1567: `ALTER DEFAULT
-- PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS
-- TO anon/authenticated/service_role`) — es decir, EXECUTE abierto a
-- `anon` de nuevo, el mismo agujero que FSECAUDIT4 cerró. `service_role`
-- no necesita GRANT explícito: lo recibe automáticamente vía esos default
-- privileges (igual que antes de este cambio).
--
-- Verificado (sin dependencias SQL internas): grep de 'create_patient('
-- en supabase/migrations/ no muestra ningún PERFORM/SELECT/trigger/vista
-- que la invoque — el único caller es PostgREST desde Pacientes.jsx. El
-- DROP no requiere CASCADE.
DROP FUNCTION IF EXISTS public.create_patient(jsonb, jsonb);

CREATE FUNCTION public.create_patient(p_profile_data jsonb, p_patient_data jsonb)
 RETURNS jsonb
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

  -- 6. Soft duplicate check: si ya existe PACIENTE con ese DNI en esa clínica, retornar {id, created:false} sin insertar.
  -- Bug #5: el filtro AND role = 'PACIENTE' es crítico — un admin con el mismo DNI no debe colisionar.
  SELECT id INTO v_existing_id
  FROM profiles
  WHERE dni      = p_profile_data->>'dni'
    AND role     = 'PACIENTE'
    AND clinic_id = v_target_clinic;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing_id, 'created', false);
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
    user_id,
    health_insurance_id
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
    NULL,
    nullif(p_profile_data->>'health_insurance_id', '')::uuid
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

  RETURN jsonb_build_object('id', v_new_id, 'created', true);
EXCEPTION
  WHEN unique_violation THEN
    -- Carrera concurrente contra idx_profiles_clinic_dni_paciente_unique
    -- (TD85, 20260721120000_td85_profiles_unique_clinic_dni_paciente.sql):
    -- dos altas simultáneas con el mismo DNI pasaron ambas el soft-check de
    -- arriba antes de que cualquiera insertara. Se resuelve con el mismo
    -- SELECT del soft-check, mismo shape {created:false} — nunca se
    -- propaga el 23505 crudo al cliente.
    SELECT id INTO v_existing_id
    FROM profiles
    WHERE dni      = p_profile_data->>'dni'
      AND role     = 'PACIENTE'
      AND clinic_id = v_target_clinic;

    RETURN jsonb_build_object('id', v_existing_id, 'created', false);
END;
$function$;

-- Reaplica textual el ACL de 20260619120000_FSECAUDIT4 (borrado por el DROP
-- de arriba). NO se agrega GRANT a service_role: lo recibe automáticamente
-- vía ALTER DEFAULT PRIVILEGES del baseline, igual que antes de este DROP.
REVOKE EXECUTE ON FUNCTION public.create_patient(jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_patient(jsonb, jsonb)
  TO authenticated;
