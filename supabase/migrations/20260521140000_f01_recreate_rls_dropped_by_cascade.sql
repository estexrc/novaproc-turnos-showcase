-- ============================================================================
-- F01.3a — Recrear objetos dropeados por CASCADE en F01.1
-- Fecha: 2026-05-22
-- Propósito: El `ALTER TABLE doctors DROP COLUMN user_id CASCADE` de F01.1
--   dropeó 4 policies y dejó rota la función is_consultation_author (que
--   PostgreSQL no dropeó porque no parsea cuerpos de funciones SQL al
--   detectar dependencias de columnas). Esta migración los recrea usando el
--   patrón nuevo: doctors.id = auth.uid() (porque doctors.id = profiles.id
--   para el médico autenticado, tras la PK compartida de F01.1).
--
-- Objetos recreados:
--   1. FUNCTION public.is_consultation_author(uuid)  — d.user_id → d.id
--   2. POLICY "Los médicos ven todos sus turnos asignados" on appointments
--   3. POLICY consultations_insert_by_author         on consultations
--   4. POLICY consultations_select_with_restriction  on consultations
--   5. POLICY consultations_update_by_author         on consultations
--
-- Fuentes de verdad para las definiciones originales:
--   - backup_pre_F01.sql (appointments policy + is_consultation_author body)
--   - 20260505100100_consultation_visibility_helpers.sql (is_consultation_author)
--   - 20260505100200_consultation_visibility_policies.sql (3 policies consultations)
--   - 20260505100400_consultation_visibility_simplify_to_model_a.sql (select final)
--
-- NO toca: RLS de profiles, patients, doctors, staff (eso es F01.3b).
--          RPC verificar_identidad_paciente (eso es F01.3c).
-- ============================================================================

-- PRE-GUARD: verificar estado esperado antes de abrir la transacción.
-- Si falla, RAISE EXCEPTION aborta sin tocar nada.
DO $$
DECLARE
  v_count  integer;
  v_body   text;
BEGIN
  -- Los 4 objetos dropeados por CASCADE no deben existir
  SELECT COUNT(*) INTO v_count
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  WHERE
    (c.relname = 'appointments' AND p.polname LIKE '%turnos asignados%')
    OR (c.relname = 'consultations' AND p.polname IN (
      'consultations_insert_by_author',
      'consultations_select_with_restriction',
      'consultations_update_by_author'
    ));

  IF v_count > 0 THEN
    RAISE EXCEPTION
      'PRE-GUARD FAIL: % objeto(s) ya existen en pg_policy. ¿Migración ya aplicada?',
      v_count;
  END IF;

  -- is_consultation_author debe existir Y referenciar user_id (señal de que está rota)
  SELECT pg_get_functiondef(oid) INTO v_body
  FROM pg_proc
  WHERE proname = 'is_consultation_author'
    AND pronargs = 1;

  IF v_body IS NULL THEN
    RAISE EXCEPTION
      'PRE-GUARD FAIL: Función is_consultation_author no existe. '
      'Estado inesperado — verificar que F01.1 se aplicó correctamente.';
  END IF;

  IF position('user_id' IN v_body) = 0 THEN
    RAISE EXCEPTION
      'PRE-GUARD FAIL: is_consultation_author existe pero ya no referencia user_id. '
      '¿Migración ya aplicada?';
  END IF;

  RAISE NOTICE 'PRE-GUARD OK: 4 policies ausentes, is_consultation_author existe y referencia user_id (rota).';
END $$;

BEGIN;

-- ============================================================================
-- 1. Reparar is_consultation_author
--    Cambio: d.user_id = auth.uid() → d.id = auth.uid()
--    Justificación: tras F01.1, doctors.id = profiles.id = auth.uid() para el
--    médico autenticado. La columna user_id ya no existe en doctors.
--    Se preserva SET search_path TO '' (presente en el backup y en buenas
--    prácticas de SECURITY DEFINER).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_consultation_author(p_consultation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.consultations c
      JOIN public.doctors d ON d.id = c.doctor_id
     WHERE c.id = p_consultation_id
       AND d.id = auth.uid()
  );
$$;

COMMENT ON FUNCTION public.is_consultation_author(uuid) IS
  'Recreada en F01.3a (2026-05-22): reemplazado d.user_id por d.id tras drop de '
  'doctors.user_id en F01.1. Helper RLS: true si el usuario actual es el médico '
  'autor de la consulta (doctors.id = auth.uid(), donde doctors.id = profiles.id). '
  'Cubre MEDICO y OWNER porque ambos tienen fila en doctors.';

-- ============================================================================
-- 2. Policy appointments — "Los médicos ven todos sus turnos asignados"
--    USING original (backup_pre_F01.sql):
--      auth.uid() IN (SELECT doctors.user_id FROM doctors WHERE doctors.id = appointments.doctor_id)
--    Era FOR SELECT (solo USING, sin WITH CHECK — confirmado en backup).
--    Nuevo patrón: appointments.doctor_id = auth.uid()
-- ============================================================================

DROP POLICY IF EXISTS "Los médicos ven todos sus turnos asignados" ON public.appointments;

CREATE POLICY "Los médicos ven todos sus turnos asignados"
  ON public.appointments
  FOR SELECT
  TO authenticated
  USING (appointments.doctor_id = auth.uid());

COMMENT ON POLICY "Los médicos ven todos sus turnos asignados" ON public.appointments IS
  'Recreada en F01.3a (2026-05-22): doctor_id = auth.uid() tras PK compartida '
  'doctors.id = profiles.id. Antes: subquery IN (SELECT doctors.user_id ...).';

-- ============================================================================
-- 3. Policy consultations — consultations_insert_by_author
--    WITH CHECK original (20260505100200):
--      clinic_id = get_my_clinic_id()
--      AND doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())
--    Nuevo patrón: doctor_id = auth.uid()
-- ============================================================================

DROP POLICY IF EXISTS consultations_insert_by_author ON public.consultations;

CREATE POLICY consultations_insert_by_author
  ON public.consultations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    clinic_id = get_my_clinic_id()
    AND doctor_id = auth.uid()
  );

COMMENT ON POLICY consultations_insert_by_author ON public.consultations IS
  'Recreada en F01.3a (2026-05-22): doctor_id = auth.uid() tras PK compartida '
  'doctors.id = profiles.id. Solo médicos crean consultas para sí mismos.';

-- ============================================================================
-- 4. Policy consultations — consultations_select_with_restriction
--    Versión final: 20260505100400 (Modelo A puro, sin whitelist M2M).
--    Cambio en Caso 2:
--      doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())
--      → doctor_id = auth.uid()
--    El resto de cláusulas (Casos 1, 3, 5) se preservan íntegramente.
--    Nota: patient_id IN (SELECT id FROM profiles WHERE user_id = auth.uid())
--    sigue siendo válido — profiles.user_id no fue dropeado en F01.
-- ============================================================================

DROP POLICY IF EXISTS consultations_select_with_restriction ON public.consultations;

CREATE POLICY consultations_select_with_restriction
  ON public.consultations
  FOR SELECT
  TO authenticated
  USING (
    -- Aislamiento multi-tenant primero (siempre)
    clinic_id = get_my_clinic_id()
    AND (
      -- Caso 1: consulta NO restringida → visible para staff de la clínica
      is_private = false

      -- Caso 2: el que mira es el médico autor (cubre MEDICO y OWNER que la creó)
      OR doctor_id = auth.uid()

      -- Caso 3: el que mira es el paciente dueño (siempre ve lo suyo).
      --         Cubre dualidad de IDs: pacientes pre-cargados (profiles.id ≠ auth.uid())
      --         y pacientes auto-registrados (profiles.id = auth.uid()).
      OR patient_id IN (SELECT id FROM public.profiles WHERE user_id = auth.uid())
      OR patient_id = auth.uid()

      -- Caso 5: superadmin (acceso global de plataforma)
      OR is_superadmin()
    )
  );

COMMENT ON POLICY consultations_select_with_restriction ON public.consultations IS
  'Recreada en F01.3a (2026-05-22): Caso 2 actualizado a doctor_id = auth.uid() '
  'tras PK compartida. Modelo A puro (Caso 4 whitelist M2M eliminado en '
  '20260505100400 por recursión RLS). Casos 1/3/5 sin cambios.';

-- ============================================================================
-- 5. Policy consultations — consultations_update_by_author
--    USING + WITH CHECK originales (20260505100200):
--      clinic_id = get_my_clinic_id()
--      AND doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())
--    Nuevo patrón: doctor_id = auth.uid() en ambas cláusulas
-- ============================================================================

DROP POLICY IF EXISTS consultations_update_by_author ON public.consultations;

CREATE POLICY consultations_update_by_author
  ON public.consultations
  FOR UPDATE
  TO authenticated
  USING (
    clinic_id = get_my_clinic_id()
    AND doctor_id = auth.uid()
  )
  WITH CHECK (
    clinic_id = get_my_clinic_id()
    AND doctor_id = auth.uid()
  );

COMMENT ON POLICY consultations_update_by_author ON public.consultations IS
  'Recreada en F01.3a (2026-05-22): doctor_id = auth.uid() en USING y WITH CHECK '
  'tras PK compartida doctors.id = profiles.id. Solo el médico autor puede editar.';

-- POST-GUARD: verificar que los 5 objetos quedaron correctamente.
-- Si falla, este RAISE EXCEPTION aborta la transacción → ROLLBACK implícito.
DO $$
DECLARE
  v_count  integer;
  v_body   text;
BEGIN
  -- Las 4 policies deben existir
  SELECT COUNT(*) INTO v_count
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  WHERE
    (c.relname = 'appointments' AND p.polname LIKE '%turnos asignados%')
    OR (c.relname = 'consultations' AND p.polname IN (
      'consultations_insert_by_author',
      'consultations_select_with_restriction',
      'consultations_update_by_author'
    ));

  IF v_count <> 4 THEN
    RAISE EXCEPTION
      'POST-GUARD FAIL: se esperaban 4 policies, encontradas %. '
      'Revisar errores de CREATE POLICY arriba.',
      v_count;
  END IF;

  -- is_consultation_author NO debe referenciar user_id
  SELECT pg_get_functiondef(oid) INTO v_body
  FROM pg_proc
  WHERE proname = 'is_consultation_author'
    AND pronargs = 1;

  IF v_body IS NULL THEN
    RAISE EXCEPTION
      'POST-GUARD FAIL: Función is_consultation_author no existe tras la migración.';
  END IF;

  IF position('user_id' IN v_body) > 0 THEN
    RAISE EXCEPTION
      'POST-GUARD FAIL: is_consultation_author sigue referenciando user_id. '
      'CREATE OR REPLACE no tuvo efecto.';
  END IF;

  RAISE NOTICE 'POST-GUARD OK: 4 policies creadas, is_consultation_author ya no referencia user_id.';
END $$;

COMMIT;
