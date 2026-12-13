-- ============================================================================
-- Migración: Policies de consultations con lógica de restricción
-- Fecha: 2026-05-05
-- Tarea: 3 de 11 del plan "Restricción de visibilidad en consultas"
--
-- Cambios:
--   1. DROP POLICY "Vision multidisciplinaria de consultas" (cmd = ALL).
--   2. CREATE POLICY SELECT con 5 casos de visibilidad.
--   3. CREATE POLICY INSERT estricta (solo médicos para sí mismos).
--   4. CREATE POLICY UPDATE estricta (solo el médico autor).
--   5. SIN policy DELETE (bloqueado por default, alineado con §7.4).
--
-- Invariante esperada post-migración:
--   Como is_private = false para todas las filas existentes, el comportamiento
--   funcional inicial debe ser equivalente al actual para staff médico.
--
-- Toda la migración va en una transacción explícita: si alguna instrucción
-- falla, rollback automático.
-- ============================================================================

BEGIN;

-- 1. Drop de la policy ALL actual --------------------------------------------

DROP POLICY IF EXISTS "Vision multidisciplinaria de consultas" ON consultations;

-- 2. Policy SELECT con lógica de restricción ---------------------------------

DROP POLICY IF EXISTS "consultations_select_with_restriction" ON consultations;
CREATE POLICY "consultations_select_with_restriction"
  ON consultations
  FOR SELECT
  TO authenticated
  USING (
    -- Aislamiento multi-tenant primero (siempre)
    clinic_id = get_my_clinic_id()
    AND (
      -- Caso 1: consulta NO restringida → visible para staff de la clínica
      is_private = false

      -- Caso 2: el que mira es el médico autor (cubre MEDICO y OWNER que la creó)
      OR doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())

      -- Caso 3: el que mira es el paciente dueño (siempre ve lo suyo)
      --         Cubre dualidad de IDs documentada en CONTEXT.md §2.2:
      --         pacientes pre-cargados (profiles.id ≠ auth.uid()) y
      --         pacientes auto-registrados (profiles.id = auth.uid()).
      OR patient_id IN (SELECT id FROM profiles WHERE user_id = auth.uid())
      OR patient_id = auth.uid()

      -- Caso 4: el médico está en la whitelist de la consulta (Modelo B)
      --         Vacío en MVP. Reservado para próxima iteración.
      OR id IN (
        SELECT consultation_id
          FROM consultation_shared_with
         WHERE doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())
      )

      -- Caso 5: superadmin (acceso global de plataforma)
      OR is_superadmin()
    )
  );

-- 3. Policy INSERT — solo médicos creando consultas para sí mismos -----------

DROP POLICY IF EXISTS "consultations_insert_by_author" ON consultations;
CREATE POLICY "consultations_insert_by_author"
  ON consultations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    -- Aislamiento multi-tenant
    clinic_id = get_my_clinic_id()
    -- El doctor_id debe corresponder al usuario autenticado
    AND doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())
  );

-- 4. Policy UPDATE — solo el médico autor de la fila -------------------------

DROP POLICY IF EXISTS "consultations_update_by_author" ON consultations;
CREATE POLICY "consultations_update_by_author"
  ON consultations
  FOR UPDATE
  TO authenticated
  USING (
    clinic_id = get_my_clinic_id()
    AND doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())
  )
  WITH CHECK (
    clinic_id = get_my_clinic_id()
    AND doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())
  );

-- 5. SIN policy DELETE -------------------------------------------------------
--    No se crea policy → DELETE queda bloqueado para todos los authenticated.
--    Solo el rol service_role (Edge Functions con service key) podrá borrar,
--    cosa que está alineada con CONTEXT.md §7.4.

COMMIT;
