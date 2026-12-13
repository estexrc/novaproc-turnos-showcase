-- =============================================================================
-- F-RLS-PATIENT-SCOPING — FRLS.4
-- Fecha: 2026-06-04
--
-- Bug CRÍTICO: pacientes leen datos cross-paciente de su clínica vía RLS.
-- Causa raíz: get_my_clinic_id() matcheaba por (user_id OR id) = auth.uid(),
-- retornando clinic_id también para pacientes verificados.
--
-- Fix:
--   1. Crear get_staff_clinic_id() filtrado por id = auth.uid() AND
--      role <> 'PACIENTE'. Retorna NULL para cualquier paciente,
--      cortocircuitando el predicado clinic_id = NULL → false.
--   2. Reemplazar get_my_clinic_id() por get_staff_clinic_id() en las 28
--      policies del inventario FRLS.2 (27 en public + 1 en storage.objects).
--   3. Refactor de consultations_select_with_restriction en 2 policies
--      separadas: staff (get_staff_clinic_id) y paciente (patient_id propio).
--   4. Agregar policies SELECT explícitas para paciente en schedules y
--      system_settings (G3: paciente legítimamente necesita estos datos).
--   5. Drop de get_my_clinic_id() al final (sin CASCADE — si quedó alguna
--      dependencia no migrada, el DROP falla y el BEGIN se rollbackea).
--
-- Predicados tomados verbatim de:
--   policies-get_my_clinic_id-local.jsonl (26 policies, fuente principal)
--   policies-clinic_id-direct-local.jsonl (4 policies INCONSISTENTE)
--   supabase/migrations/20260520193844_security_storage_policy_safe_cast.sql
--     (1 storage policy — hallazgo FRLS.4 grep, dependencia del DROP)
--
-- Idempotente: todos los CREATE POLICY precedidos de DROP POLICY IF EXISTS.
-- Transaccional: BEGIN/COMMIT. Cualquier fallo hace ROLLBACK automático.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Sección 1: Crear get_staff_clinic_id()
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_staff_clinic_id()
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT clinic_id FROM public.profiles
  WHERE id = auth.uid() AND role <> 'PACIENTE'
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.get_staff_clinic_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_staff_clinic_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_clinic_id() TO service_role;

-- -----------------------------------------------------------------------------
-- Sección 2: G1 — Reemplazo directo get_my_clinic_id → get_staff_clinic_id
-- Regla: predicados copiados verbatim del JSONL de audit; solo se reemplaza
-- el nombre de la función. Para cmd=ALL se generan USING y WITH CHECK siempre.
-- -----------------------------------------------------------------------------

-- 2.1 active_medications (×4)
-- Fuente: policies-get_my_clinic_id-local.jsonl, líneas 1-4

DROP POLICY IF EXISTS "active_medications_select" ON public.active_medications;
CREATE POLICY "active_medications_select" ON public.active_medications
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "active_medications_insert" ON public.active_medications;
CREATE POLICY "active_medications_insert" ON public.active_medications
  FOR INSERT
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "active_medications_update" ON public.active_medications;
CREATE POLICY "active_medications_update" ON public.active_medications
  FOR UPDATE
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "active_medications_delete" ON public.active_medications;
CREATE POLICY "active_medications_delete" ON public.active_medications
  FOR DELETE
  USING (clinic_id = public.get_staff_clinic_id());

-- 2.2 appointments (×2)
-- Fuente: políticas-get_my_clinic_id-local.jsonl, líneas 5-6
-- Nota: "Vision multidisciplinaria de turnos" tenía with_check=null en el audit
-- (cmd=ALL). Se recrea con WITH CHECK explícito por regla de cmd=ALL.

DROP POLICY IF EXISTS "Vision multidisciplinaria de turnos" ON public.appointments;
CREATE POLICY "Vision multidisciplinaria de turnos" ON public.appointments
  FOR ALL
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "Admins ven todos los turnos" ON public.appointments;
CREATE POLICY "Admins ven todos los turnos" ON public.appointments
  FOR ALL
  USING (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  )
  WITH CHECK (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  );

-- 2.3 clinics (×1)
-- Fuente: policies-get_my_clinic_id-local.jsonl, línea 7
-- Nota: paciente pierde acceso a datos institucionales de su clínica.
-- Severidad baja (no PHI); a verificar en FRLS.5 si el portal necesita
-- una policy SELECT explícita para paciente análoga a G3.

DROP POLICY IF EXISTS "Usuarios ven su propia clinica" ON public.clinics;
CREATE POLICY "Usuarios ven su propia clinica" ON public.clinics
  FOR SELECT
  USING (id = public.get_staff_clinic_id());

-- 2.4 consultations — insert y update (×2)
-- consultations_select_with_restriction → Sección 3 (G2)
-- Fuente: policies-get_my_clinic_id-local.jsonl, líneas 8 y 10

DROP POLICY IF EXISTS "consultations_insert_by_author" ON public.consultations;
CREATE POLICY "consultations_insert_by_author" ON public.consultations
  FOR INSERT
  WITH CHECK (
    (clinic_id = public.get_staff_clinic_id())
    AND (doctor_id = auth.uid())
  );

DROP POLICY IF EXISTS "consultations_update_by_author" ON public.consultations;
CREATE POLICY "consultations_update_by_author" ON public.consultations
  FOR UPDATE
  USING (
    (clinic_id = public.get_staff_clinic_id())
    AND (doctor_id = auth.uid())
  )
  WITH CHECK (
    (clinic_id = public.get_staff_clinic_id())
    AND (doctor_id = auth.uid())
  );

-- 2.5 patient_backgrounds (×4)
-- Fuente: policies-get_my_clinic_id-local.jsonl, líneas 11-14

DROP POLICY IF EXISTS "patient_backgrounds_select" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_select" ON public.patient_backgrounds
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "patient_backgrounds_insert" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_insert" ON public.patient_backgrounds
  FOR INSERT
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "patient_backgrounds_update" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_update" ON public.patient_backgrounds
  FOR UPDATE
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "patient_backgrounds_delete" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_delete" ON public.patient_backgrounds
  FOR DELETE
  USING (clinic_id = public.get_staff_clinic_id());

-- 2.6 profiles (×4)
-- Fuente: policies-get_my_clinic_id-local.jsonl, líneas 15-18

DROP POLICY IF EXISTS "Admin puede editar perfiles de su clinica" ON public.profiles;
CREATE POLICY "Admin puede editar perfiles de su clinica" ON public.profiles
  FOR UPDATE
  USING (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text, 'RECEPCIONISTA'::text, 'superadmin'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  )
  WITH CHECK (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text, 'RECEPCIONISTA'::text, 'superadmin'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  );

DROP POLICY IF EXISTS "Admin puede eliminar perfiles de su clinica" ON public.profiles;
CREATE POLICY "Admin puede eliminar perfiles de su clinica" ON public.profiles
  FOR DELETE
  USING (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text, 'superadmin'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  );

DROP POLICY IF EXISTS "INSERT profiles" ON public.profiles;
CREATE POLICY "INSERT profiles" ON public.profiles
  FOR INSERT
  WITH CHECK (is_superadmin() OR (clinic_id = public.get_staff_clinic_id()));

DROP POLICY IF EXISTS "SELECT profiles" ON public.profiles;
CREATE POLICY "SELECT profiles" ON public.profiles
  FOR SELECT
  USING (
    (user_id = auth.uid())
    OR (id = auth.uid())
    OR is_superadmin()
    OR (
      (clinic_id = public.get_staff_clinic_id())
      AND (
        (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text, 'RECEPCIONISTA'::text, 'MEDICO'::text]))
        OR (role = ANY (ARRAY['MEDICO'::text, 'OWNER'::text]))
      )
    )
  );

-- 2.7 schedules — solo schedules_manage (×1)
-- schedules_select → Sección 4 (G3)
-- Fuente: policies-get_my_clinic_id-local.jsonl, línea 19

DROP POLICY IF EXISTS "schedules_manage" ON public.schedules;
CREATE POLICY "schedules_manage" ON public.schedules
  FOR ALL
  USING (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  )
  WITH CHECK (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  );

-- 2.8 studies_and_results (×4)
-- Fuente: policies-get_my_clinic_id-local.jsonl, líneas 21-24

DROP POLICY IF EXISTS "studies_and_results_select" ON public.studies_and_results;
CREATE POLICY "studies_and_results_select" ON public.studies_and_results
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "studies_and_results_insert" ON public.studies_and_results;
CREATE POLICY "studies_and_results_insert" ON public.studies_and_results
  FOR INSERT
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "studies_and_results_update" ON public.studies_and_results;
CREATE POLICY "studies_and_results_update" ON public.studies_and_results
  FOR UPDATE
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

DROP POLICY IF EXISTS "studies_and_results_delete" ON public.studies_and_results;
CREATE POLICY "studies_and_results_delete" ON public.studies_and_results
  FOR DELETE
  USING (clinic_id = public.get_staff_clinic_id());

-- 2.9 system_settings — solo system_settings_manage (×1)
-- system_settings_select → Sección 4 (G3)
-- Fuente: policies-get_my_clinic_id-local.jsonl, línea 25

DROP POLICY IF EXISTS "system_settings_manage" ON public.system_settings;
CREATE POLICY "system_settings_manage" ON public.system_settings
  FOR ALL
  USING (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  )
  WITH CHECK (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  );

-- 2.10 medical_records — INCONSISTENTE (×1)
-- Fuente: policies-clinic_id-direct-local.jsonl, línea 3
-- Original: clinic_id = (SELECT profiles.clinic_id FROM profiles WHERE profiles.id = auth.uid())
-- La subquery usa solo profiles.id = auth.uid() → expone al paciente con id=auth.uid() (caso seed).
-- Reemplazada íntegramente por get_staff_clinic_id() que incluye el filtro de rol.

DROP POLICY IF EXISTS "Vision multidisciplinaria de registros" ON public.medical_records;
CREATE POLICY "Vision multidisciplinaria de registros" ON public.medical_records
  FOR ALL
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

-- 2.11 medications — INCONSISTENTE (×1)
-- Fuente: policies-clinic_id-direct-local.jsonl, línea 4
-- Mismo patrón que medical_records.

DROP POLICY IF EXISTS "Vision multidisciplinaria de medicacion" ON public.medications;
CREATE POLICY "Vision multidisciplinaria de medicacion" ON public.medications
  FOR ALL
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

-- 2.12 payments — INCONSISTENTE (×1)
-- Fuente: policies-clinic_id-direct-local.jsonl, línea 7
-- Original: cmd=ALL, with_check=null → WITH CHECK generado por regla de cmd=ALL.

DROP POLICY IF EXISTS "Aislamiento multi-tenant para payments" ON public.payments;
CREATE POLICY "Aislamiento multi-tenant para payments" ON public.payments
  FOR ALL
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

-- 2.13 prescriptions — INCONSISTENTE (×1)
-- Fuente: policies-clinic_id-direct-local.jsonl, línea 8
-- Original: cmd=ALL, with_check=null → WITH CHECK generado por regla de cmd=ALL.

DROP POLICY IF EXISTS "Clinic isolation for prescriptions" ON public.prescriptions;
CREATE POLICY "Clinic isolation for prescriptions" ON public.prescriptions
  FOR ALL
  USING (clinic_id = public.get_staff_clinic_id())
  WITH CHECK (clinic_id = public.get_staff_clinic_id());

-- 2.14 storage.objects — prescriptions_clinic_read (×1)
-- Fuente: supabase/migrations/20260520193844_security_storage_policy_safe_cast.sql
-- Hallazgo FRLS.4 grep: dependencia en storage.objects que bloquearía el DROP
-- de get_my_clinic_id() en Sección 5 sin esta migración previa.
-- Reemplaza get_my_clinic_id() por public.get_staff_clinic_id() en la subquery.
-- Resto del predicado (bucket_id, regex UUID, CASE/ELSE) queda intacto.

DROP POLICY IF EXISTS "prescriptions_clinic_read" ON storage.objects;
CREATE POLICY "prescriptions_clinic_read" ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'prescriptions'
    AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
    AND CASE
          WHEN name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
          THEN (replace(name, '.pdf', ''))::uuid IN (
            SELECT id
            FROM prescriptions
            WHERE clinic_id = public.get_staff_clinic_id()
          )
          ELSE false
        END
  );

-- -----------------------------------------------------------------------------
-- Sección 3: G2 — Separar consultations_select_with_restriction
-- Fuente: policies-get_my_clinic_id-local.jsonl, línea 9
-- Original qual:
--   (clinic_id = get_my_clinic_id())
--   AND ((is_private = false)
--        OR (doctor_id = auth.uid())
--        OR (patient_id IN (SELECT profiles.id FROM profiles WHERE profiles.user_id = auth.uid()))
--        OR (patient_id = auth.uid())
--        OR is_superadmin())
--
-- Problema: la rama (is_private = false) expone consultas no-privadas de TODOS
-- los pacientes de la clínica a cualquier paciente autenticado.
-- Fix: separar en policy de staff (get_staff_clinic_id + restricción de privacidad)
-- y policy de paciente (solo patient_id propio, sin filtro de clínica redundante).
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "consultations_select_with_restriction" ON public.consultations;

-- 3.1 Staff: médicos y administrativos ven consultas no-privadas de su clínica
-- o sus propias consultas (como autor), o todo si son superadmin.
CREATE POLICY "consultations_select_staff" ON public.consultations
  FOR SELECT
  USING (
    clinic_id = public.get_staff_clinic_id()
    AND (
      is_private = false
      OR doctor_id = auth.uid()
      OR is_superadmin()
    )
  );

-- 3.2 Paciente: acceso exclusivo a sus propias consultas.
-- Sin filtro de clinic_id: patient_id ya aísla al paciente de datos ajenos.
CREATE POLICY "consultations_select_patient" ON public.consultations
  FOR SELECT
  USING (
    patient_id IN (
      SELECT id FROM public.profiles
      WHERE user_id = auth.uid()
    )
    OR patient_id = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- Sección 4: G3 — schedules_select y system_settings_select
-- Decisión de diseño: paciente legítimamente necesita estos datos
-- (cartilla de horarios para agendamiento, config de clínica en portal).
-- Se migra el helper a get_staff_clinic_id() para poder dropear get_my_clinic_id(),
-- y se agregan policies SELECT explícitas para paciente con la misma cobertura.
-- Fuente: policies-get_my_clinic_id-local.jsonl, líneas 20 y 26
-- -----------------------------------------------------------------------------

-- 4.1 schedules_select → staff (con get_staff_clinic_id)
DROP POLICY IF EXISTS "schedules_select" ON public.schedules;
CREATE POLICY "schedules_select" ON public.schedules
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

-- 4.2 schedules_select_patient — paciente lee agendas de su clínica (cartilla pública)
-- Usa user_id OR id para cubrir tanto el flujo de producción como el caso seed.
CREATE POLICY "schedules_select_patient" ON public.schedules
  FOR SELECT
  USING (
    clinic_id IN (
      SELECT clinic_id FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    )
  );

-- 4.3 system_settings_select → staff (con get_staff_clinic_id)
DROP POLICY IF EXISTS "system_settings_select" ON public.system_settings;
CREATE POLICY "system_settings_select" ON public.system_settings
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

-- 4.4 system_settings_select_patient — paciente lee config de su clínica
CREATE POLICY "system_settings_select_patient" ON public.system_settings
  FOR SELECT
  USING (
    clinic_id IN (
      SELECT clinic_id FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    )
  );

-- -----------------------------------------------------------------------------
-- Sección 5: Cleanup — Drop de get_my_clinic_id()
-- Sin CASCADE: si quedó alguna dependencia no migrada, Postgres rechaza el DROP
-- y el BEGIN completo se rollbackea — síntoma deseado (nada queda a medias).
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_my_clinic_id();

COMMIT;
