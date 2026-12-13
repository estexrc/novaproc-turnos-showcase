-- F02.3: Agregar clinic_id a active_medications y studies_and_results
-- Patrón idéntico al aplicado en F02.2 (patient_backgrounds):
--   ADD COLUMN → backfill vía patient_id → guard anti-NULL → NOT NULL → índice → RLS directa
-- Ambas tablas tienen 0 filas — backfill vacío, sin riesgo de downtime.

-- ============================================================
-- TABLA: active_medications
-- ============================================================

-- 1. ADD COLUMN
ALTER TABLE active_medications ADD COLUMN clinic_id uuid REFERENCES clinics(id);

-- 2. Backfill vía patient_id → profiles (vacío, incluido por consistencia)
UPDATE active_medications t
SET clinic_id = p.clinic_id
FROM profiles p
WHERE p.id = t.patient_id;

-- 3. Guard anti-NULL
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM active_medications WHERE clinic_id IS NULL) THEN
    RAISE EXCEPTION 'Backfill incompleto en active_medications: existen filas con clinic_id NULL';
  END IF;
END $$;

-- 4. SET NOT NULL
ALTER TABLE active_medications ALTER COLUMN clinic_id SET NOT NULL;

-- 5. Índice
CREATE INDEX IF NOT EXISTS idx_active_medications_clinic_id ON active_medications(clinic_id);

-- 6. RLS — reemplazar filtro indirecto por filtro directo

DROP POLICY IF EXISTS active_medications_select ON active_medications;
DROP POLICY IF EXISTS active_medications_insert ON active_medications;
DROP POLICY IF EXISTS active_medications_update ON active_medications;
DROP POLICY IF EXISTS active_medications_delete ON active_medications;

CREATE POLICY active_medications_select ON active_medications
  FOR SELECT USING (clinic_id = get_my_clinic_id());

CREATE POLICY active_medications_insert ON active_medications
  FOR INSERT WITH CHECK (clinic_id = get_my_clinic_id());

CREATE POLICY active_medications_update ON active_medications
  FOR UPDATE USING (clinic_id = get_my_clinic_id())
  WITH CHECK (clinic_id = get_my_clinic_id());

CREATE POLICY active_medications_delete ON active_medications
  FOR DELETE USING (clinic_id = get_my_clinic_id());


-- ============================================================
-- TABLA: studies_and_results
-- Nota: tiene dos FKs (patient_id → profiles, consultation_id → consultations).
-- El backfill se resuelve SIEMPRE vía patient_id, nunca vía consultation_id.
-- ============================================================

-- 1. ADD COLUMN
ALTER TABLE studies_and_results ADD COLUMN clinic_id uuid REFERENCES clinics(id);

-- 2. Backfill vía patient_id → profiles (vacío, incluido por consistencia)
UPDATE studies_and_results t
SET clinic_id = p.clinic_id
FROM profiles p
WHERE p.id = t.patient_id;

-- 3. Guard anti-NULL
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM studies_and_results WHERE clinic_id IS NULL) THEN
    RAISE EXCEPTION 'Backfill incompleto en studies_and_results: existen filas con clinic_id NULL';
  END IF;
END $$;

-- 4. SET NOT NULL
ALTER TABLE studies_and_results ALTER COLUMN clinic_id SET NOT NULL;

-- 5. Índice
CREATE INDEX IF NOT EXISTS idx_studies_and_results_clinic_id ON studies_and_results(clinic_id);

-- 6. RLS — reemplazar filtro indirecto por filtro directo

DROP POLICY IF EXISTS studies_and_results_select ON studies_and_results;
DROP POLICY IF EXISTS studies_and_results_insert ON studies_and_results;
DROP POLICY IF EXISTS studies_and_results_update ON studies_and_results;
DROP POLICY IF EXISTS studies_and_results_delete ON studies_and_results;

CREATE POLICY studies_and_results_select ON studies_and_results
  FOR SELECT USING (clinic_id = get_my_clinic_id());

CREATE POLICY studies_and_results_insert ON studies_and_results
  FOR INSERT WITH CHECK (clinic_id = get_my_clinic_id());

CREATE POLICY studies_and_results_update ON studies_and_results
  FOR UPDATE USING (clinic_id = get_my_clinic_id())
  WITH CHECK (clinic_id = get_my_clinic_id());

CREATE POLICY studies_and_results_delete ON studies_and_results
  FOR DELETE USING (clinic_id = get_my_clinic_id());


-- ============================================================
-- ROLLBACK REFERENCE — policies reemplazadas (no ejecutar)
-- ============================================================
--
-- active_medications (4 policies previas):
--
--   active_medications_select (SELECT):
--     USING (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--
--   active_medications_insert (INSERT):
--     WITH CHECK (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--
--   active_medications_update (UPDATE):
--     USING (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--     WITH CHECK (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--
--   active_medications_delete (DELETE):
--     USING (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--
-- studies_and_results (4 policies previas):
--
--   studies_and_results_select (SELECT):
--     USING (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--
--   studies_and_results_insert (INSERT):
--     WITH CHECK (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--
--   studies_and_results_update (UPDATE):
--     USING (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--     WITH CHECK (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
--
--   studies_and_results_delete (DELETE):
--     USING (patient_id IN (
--       SELECT profiles.id FROM profiles WHERE profiles.clinic_id = get_my_clinic_id()
--     ))
