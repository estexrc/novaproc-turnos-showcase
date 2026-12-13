-- =====================================================================
-- F-COBERTURAS.1 — puente doctor_health_insurances + RLS + fix RPC
-- create_patient (T-FIX-PATIENT-INSURANCE-FK) + backfill heurístico.
-- =====================================================================
-- Insumos: docs/features/active/F-COBERTURAS.md §3.1-§3.3 (diseño) +
--   docs/audits/AUDIT-F-COBERTURAS-as-is.md §2.2/§3.3 (AS-IS).
--
-- Alcance de esta tarjeta (D1 del doc): SOLO local. db push queda
-- prohibido hasta que la feature complete smoke (.2/.3/.4).
--
-- Decisiones relevantes:
--   §2 supuesto sin fork: doctor_health_insurances lleva clinic_id como
--     defensa en profundidad (invariante P2), aunque doctor_id ya lo
--     implique transitivamente.
--   §2 supuesto sin fork: sin trigger de auditoría — no es PHI, mismo
--     criterio que lab_catalog (precedente F-LAB-ORDERS.1). PROHIBIDO
--     explícito de esta tarjeta, no se agrega trg_audit_* acá.
--   D5: profiles.health_insurance_id NULL = no evaluable = sin aviso.
--     T-FIX-PATIENT-INSURANCE-FK (audit §2.2) hace que create_patient
--     (PAC3) pierda el FK en el alta aunque Pacientes.jsx lo envíe en
--     p_profile_data — esta tarjeta lo corrige + backfill heurístico
--     (match exacto de nombre, sin fuzzy) para achicar la población NULL.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Tabla puente doctor_health_insurances (§3.1)
-- ---------------------------------------------------------------------
CREATE TABLE public.doctor_health_insurances (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id            uuid NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  health_insurance_id  uuid NOT NULL REFERENCES public.health_insurances(id),
  clinic_id            uuid NOT NULL REFERENCES public.clinics(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (doctor_id, health_insurance_id)
);

COMMENT ON TABLE public.doctor_health_insurances IS
  'F-COBERTURAS.1: coberturas (obras sociales/prepagas) aceptadas por cada '
  'médico. Sin filas para un doctor_id = "sin declaración" (D4 del doc) — '
  'el portal no muestra chips y el aviso de cobertura no se dispara. Sin '
  'trigger de auditoría: no es PHI, mismo criterio que lab_catalog.';

COMMENT ON COLUMN public.doctor_health_insurances.clinic_id IS
  'Defensa en profundidad (invariante P2) — redundante con doctors.clinic_id '
  'pero simplifica RLS y queda para performance/claridad en queries.';

CREATE INDEX idx_dhi_doctor_id ON public.doctor_health_insurances (doctor_id);
CREATE INDEX idx_dhi_clinic_id ON public.doctor_health_insurances (clinic_id);

-- ---------------------------------------------------------------------
-- 2) RLS — molde de 3 policies (§3.2)
-- ---------------------------------------------------------------------
ALTER TABLE public.doctor_health_insurances ENABLE ROW LEVEL SECURITY;

CREATE POLICY "dhi_select_staff" ON public.doctor_health_insurances
  FOR SELECT
  TO authenticated
  USING (clinic_id = public.get_staff_clinic_id());

-- Predicado calcado verbatim de schedules_select_patient
-- (20260604121313_FRLS_01_staff_clinic_id_scoping.sql, Sección 4.2).
CREATE POLICY "dhi_select_patient" ON public.doctor_health_insurances
  FOR SELECT
  TO authenticated
  USING (
    clinic_id IN (
      SELECT clinic_id FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    )
  );

-- El MEDICO no gestiona sus propias coberturas en v1 (lo hace el
-- ADMIN/OWNER de la clínica desde Profesionales.jsx/Ajustes.jsx — .2/.3).
CREATE POLICY "dhi_manage" ON public.doctor_health_insurances
  FOR ALL
  TO authenticated
  USING (
    public.get_my_role() = ANY (ARRAY['ADMIN','OWNER'])
    AND clinic_id = public.get_staff_clinic_id()
  )
  WITH CHECK (
    public.get_my_role() = ANY (ARRAY['ADMIN','OWNER'])
    AND clinic_id = public.get_staff_clinic_id()
  );

-- ---------------------------------------------------------------------
-- 3) Fix RPC create_patient — T-FIX-PATIENT-INSURANCE-FK (§3.3)
-- ---------------------------------------------------------------------
-- Base: definición vigente en
--   20260605141658_fpsvc_drop_legacy_patient_columns.sql (L103-152).
-- Cambio QUIRÚRGICO: se suma health_insurance_id al INSERT INTO profiles,
-- extraído de p_profile_data con el mismo patrón que birth_date
-- (nullif(...,'')::tipo — ''/ausente → NULL). Nada más cambia: misma
-- firma, mismo SECURITY DEFINER, mismo search_path, misma lógica de
-- validación/soft-duplicate (Bug #5).
--
-- GRANTs: la migración base (fpsvc) no declaraba REVOKE/GRANT fuera del
-- cuerpo — el hardening posterior (20260619120000_FSECAUDIT4) dejó el ACL
-- en {authenticated, service_role}. CREATE OR REPLACE con firma idéntica
-- (jsonb, jsonb) preserva el ACL existente automáticamente en Postgres:
-- no hace falta re-declarar REVOKE/GRANT acá.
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

  RETURN v_new_id;
END;
$function$;

-- ---------------------------------------------------------------------
-- 4) Backfill heurístico (§3.3) — match EXACTO de nombre, sin fuzzy.
--    Solo filas con FK NULL y texto poblado. Lo que no matchea queda
--    NULL (D5 del doc: quedan sin aviso de cobertura hasta que alguien
--    edite su ficha, aceptado como riesgo).
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_updated_count   integer;
  v_unmatched_count integer;
BEGIN
  UPDATE public.profiles
  SET health_insurance_id = hi.id
  FROM public.patients p
  JOIN public.health_insurances hi ON hi.name = p.obra_social
  WHERE profiles.id = p.id
    AND profiles.health_insurance_id IS NULL
    AND p.obra_social IS NOT NULL
    AND p.obra_social <> '';

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  -- Candidatas que siguieron sin match tras el UPDATE de arriba: tenían
  -- texto poblado pero ningún health_insurances.name coincide exacto.
  SELECT count(*) INTO v_unmatched_count
  FROM public.patients p
  JOIN public.profiles pr ON pr.id = p.id
  WHERE pr.health_insurance_id IS NULL
    AND p.obra_social IS NOT NULL
    AND p.obra_social <> '';

  RAISE NOTICE 'F-COBERTURAS.1 backfill: % filas actualizadas (profiles.health_insurance_id backfilleado desde patients.obra_social), % filas candidatas sin match (obra_social poblado sin correspondencia exacta en health_insurances.name)',
    v_updated_count, v_unmatched_count;
END;
$$;

COMMIT;
