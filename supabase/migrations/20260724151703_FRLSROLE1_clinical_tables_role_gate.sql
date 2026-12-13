-- =============================================================================
-- F-RLS-ROLE-CLINICAL.1 — Gate de rol (MEDICO/OWNER) en las 4 tablas clínicas
-- que hoy solo validan clinic_id: patient_backgrounds, consultations,
-- medications, nutrition_measurements.
-- Fecha: 2026-07-24
--
-- Motivo: las policies de staff de estas 4 tablas se escribieron con el
-- molde `clinic_id = get_staff_clinic_id()` (F02.2/F02.3, FRLS_01 2026-06-04,
-- F-HCD-VERT.2a) sin gate de rol adicional — cualquier staff autenticado de
-- la clínica, incluidos ADMIN y RECEPCIONISTA (que no participan del acto
-- clínico), puede leer y escribir PHI (antecedentes, notas de consulta,
-- medicación, mediciones antropométricas). Exposición preexistente,
-- detectada como hallazgo derivado durante el audit de F-HCD-EXPORT — no
-- introducida por esa feature. Gate de piloto.
--
-- Insumo: docs/audits/AUDIT-F-RLS-ROLE-CLINICAL-as-is.md NO existe en el
-- repo al momento de escribir esta migración (confirmado por búsqueda de
-- archivo y full-text sobre todo el árbol de trabajo). El estado "as-is" se
-- reconstruyó directamente contra las fuentes primarias en su lugar:
--   - supabase/migrations/20260604121313_FRLS_01_staff_clinic_id_scoping.sql
--     (consultations_select_staff / _select_patient / _insert_by_author /
--     _update_by_author; patient_backgrounds ×4)
--   - supabase/migrations/20260612134419_audit_ext_rls_hardening.sql
--     (medications: "Vision multidisciplinaria de medicacion" conservada tal
--     cual; medications_select_patient)
--   - supabase/migrations/20260706130000_FHCDVERT2a_nutrition_measurements.sql
--     (nutrition_measurements ×3)
--   - pg_policies contra la DB local (post `db reset` + seed), volcado en
--     docs/features/active/F-RLS-ROLE-CLINICAL.md
-- Confirmado que ninguna migración posterior a esas tres (hasta
-- 20260722120000_FHCDEXPORT1 inclusive, la más reciente del repo) vuelve a
-- tocar RLS de estas 4 tablas. Decisiones D1-D7 confirmadas por el
-- Arquitecto — detalle completo en docs/features/active/F-RLS-ROLE-CLINICAL.md.
--
-- Gate (molde, calcado del mismo patrón ya vigente en
-- clinical_documents_select/_insert, F-HCD-DOCS 20260722100000):
--   public.is_superadmin()
--   OR (clinic_id = public.get_staff_clinic_id()
--       AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
-- ADMIN y RECEPCIONISTA quedan afuera de las 4 tablas (D2). Sin RPC
-- adicional (D4): las policies son la única barrera.
--
-- Reemplazo, no aditivo: cada policy tocada es DROP POLICY IF EXISTS +
-- CREATE POLICY con el mismo nombre (convención del proyecto — sin ALTER
-- POLICY). Sin dependencia de frontend: el frontend ya oculta pestañas/
-- acciones por rol (gate de cliente), pero la barrera real pasa a ser
-- server-side; no requiere ningún cambio de código para funcionar.
--
-- Corrige además drift de TO (D5): toda policy tocada en esta migración
-- suma `TO authenticated` explícito — ninguna lo tenía hoy, salvo
-- medications_select_patient (ya lo tenía) y consultations_select_patient,
-- ninguna de las dos se toca en esta migración.
--
-- Fuera de alcance (D7 + PROHIBIDO de la tarjeta): triggers de auditoría de
-- patient_backgrounds/medications (tarjeta aparte), helpers de RLS
-- (get_my_role/get_staff_clinic_id/is_superadmin), handle_audit_log(),
-- insert_audit_log(), y cualquier tabla fuera de las 4 listadas arriba.
--
-- Idempotente: todo CREATE POLICY precedido de DROP POLICY IF EXISTS.
-- Transaccional: BEGIN/COMMIT.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- a) patient_backgrounds — DROP + CREATE de las 4 policies (SELECT/INSERT/
-- UPDATE/DELETE) con el molde. Se CONSERVA la policy DELETE (con el gate
-- nuevo) — la quita de DELETE se decidió solo para medications (D6), no acá.
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "patient_backgrounds_select" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_select" ON public.patient_backgrounds
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

DROP POLICY IF EXISTS "patient_backgrounds_insert" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_insert" ON public.patient_backgrounds
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

DROP POLICY IF EXISTS "patient_backgrounds_update" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_update" ON public.patient_backgrounds
  FOR UPDATE
  TO authenticated
  USING (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  )
  WITH CHECK (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

DROP POLICY IF EXISTS "patient_backgrounds_delete" ON public.patient_backgrounds;
CREATE POLICY "patient_backgrounds_delete" ON public.patient_backgrounds
  FOR DELETE
  TO authenticated
  USING (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

-- -----------------------------------------------------------------------------
-- b) consultations — SOLO consultations_select_staff suma el gate de rol,
-- preservando tal cual el bloque de restricción vigente (is_private=false OR
-- doctor_id=auth.uid() OR is_superadmin()). consultations_select_patient NO
-- SE TOCA bajo ninguna circunstancia. consultations_insert_by_author /
-- _update_by_author se recrean SOLO para sumar TO authenticated, con el
-- predicado literal idéntico al vigente (ya acotadas por
-- doctor_id = auth.uid()) — sin gate de rol nuevo. Sin policy DELETE (no
-- existe hoy, deliberado).
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "consultations_select_staff" ON public.consultations;
CREATE POLICY "consultations_select_staff" ON public.consultations
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND (
        is_private = false
        OR doctor_id = auth.uid()
        OR is_superadmin()
      )
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

DROP POLICY IF EXISTS "consultations_insert_by_author" ON public.consultations;
CREATE POLICY "consultations_insert_by_author" ON public.consultations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (clinic_id = public.get_staff_clinic_id())
    AND (doctor_id = auth.uid())
  );

DROP POLICY IF EXISTS "consultations_update_by_author" ON public.consultations;
CREATE POLICY "consultations_update_by_author" ON public.consultations
  FOR UPDATE
  TO authenticated
  USING (
    (clinic_id = public.get_staff_clinic_id())
    AND (doctor_id = auth.uid())
  )
  WITH CHECK (
    (clinic_id = public.get_staff_clinic_id())
    AND (doctor_id = auth.uid())
  );

-- -----------------------------------------------------------------------------
-- c) medications — DROP de la policy ALL única ("Vision multidisciplinaria
-- de medicacion") + CREATE de 3 policies separadas SELECT/INSERT/UPDATE con
-- el molde. SIN policy DELETE (D6, inmutabilidad — Ley 26.529).
-- medications_select_patient NO SE TOCA.
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Vision multidisciplinaria de medicacion" ON public.medications;

DROP POLICY IF EXISTS "medications_select_staff" ON public.medications;
CREATE POLICY "medications_select_staff" ON public.medications
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

DROP POLICY IF EXISTS "medications_insert_staff" ON public.medications;
CREATE POLICY "medications_insert_staff" ON public.medications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

DROP POLICY IF EXISTS "medications_update_staff" ON public.medications;
CREATE POLICY "medications_update_staff" ON public.medications
  FOR UPDATE
  TO authenticated
  USING (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  )
  WITH CHECK (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

-- -----------------------------------------------------------------------------
-- d) nutrition_measurements — SOLO nutrition_measurements_select_staff suma
-- el gate de rol. INSERT/UPDATE (by_author / by_author_sameday) se recrean
-- SOLO para sumar TO authenticated, predicado literal idéntico al vigente
-- (incluida la ventana de mismo día calendario AR) — sin gate de rol nuevo.
-- Sin policy DELETE (ya inmutable).
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "nutrition_measurements_select_staff" ON public.nutrition_measurements;
CREATE POLICY "nutrition_measurements_select_staff"
  ON public.nutrition_measurements
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (
      clinic_id = public.get_staff_clinic_id()
      AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER'])
    )
  );

DROP POLICY IF EXISTS "nutrition_measurements_insert_by_author" ON public.nutrition_measurements;
CREATE POLICY "nutrition_measurements_insert_by_author"
  ON public.nutrition_measurements
  FOR INSERT
  TO authenticated
  WITH CHECK (
    clinic_id = public.get_staff_clinic_id()
    AND doctor_id = auth.uid()
  );

DROP POLICY IF EXISTS "nutrition_measurements_update_by_author_sameday" ON public.nutrition_measurements;
CREATE POLICY "nutrition_measurements_update_by_author_sameday"
  ON public.nutrition_measurements
  FOR UPDATE
  TO authenticated
  USING (
    clinic_id = public.get_staff_clinic_id()
    AND doctor_id = auth.uid()
    -- created_at::date SIN "AT TIME ZONE" castea con el TimeZone de la
    -- sesión (típicamente UTC), no con AR — literal idéntico al vigente
    -- (20260706130000_FHCDVERT2a_nutrition_measurements.sql).
    AND (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
        = (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
  )
  WITH CHECK (
    clinic_id = public.get_staff_clinic_id()
    AND doctor_id = auth.uid()
  );

COMMIT;
