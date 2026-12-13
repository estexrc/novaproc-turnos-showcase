-- F02.2: Agregar clinic_id a patient_backgrounds y simplificar RLS a filtro directo.
-- El frontend (F02.1) ya envía clinic_id en el upsert; esta migración materializa la columna.

-- ─── 1. Agregar columna ────────────────────────────────────────────────────────
ALTER TABLE patient_backgrounds
  ADD COLUMN clinic_id uuid REFERENCES clinics(id);

-- ─── 2. Backfill vía JOIN a profiles ──────────────────────────────────────────
UPDATE patient_backgrounds pb
SET    clinic_id = p.clinic_id
FROM   profiles p
WHERE  p.id = pb.patient_id;

-- ─── 3. Verificación de seguridad — aborta si el backfill quedó incompleto ────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM patient_backgrounds WHERE clinic_id IS NULL) THEN
    RAISE EXCEPTION 'Backfill incompleto: existen filas con clinic_id NULL en patient_backgrounds';
  END IF;
END $$;

-- ─── 4. Hacer NOT NULL ────────────────────────────────────────────────────────
ALTER TABLE patient_backgrounds
  ALTER COLUMN clinic_id SET NOT NULL;

-- ─── 5. Índice ────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_patient_backgrounds_clinic_id
  ON patient_backgrounds(clinic_id);

-- ─── 6. Reescritura de RLS: filtro directo ────────────────────────────────────
-- 6a. Drop de policies antiguas (predicado indirecto vía profiles)
DROP POLICY IF EXISTS patient_backgrounds_select ON patient_backgrounds;
DROP POLICY IF EXISTS patient_backgrounds_insert ON patient_backgrounds;
DROP POLICY IF EXISTS patient_backgrounds_update ON patient_backgrounds;
DROP POLICY IF EXISTS patient_backgrounds_delete ON patient_backgrounds;

-- 6b. Policies nuevas con filtro directo
CREATE POLICY patient_backgrounds_select ON patient_backgrounds
  FOR SELECT
  USING (clinic_id = get_my_clinic_id());

CREATE POLICY patient_backgrounds_insert ON patient_backgrounds
  FOR INSERT
  WITH CHECK (clinic_id = get_my_clinic_id());

CREATE POLICY patient_backgrounds_update ON patient_backgrounds
  FOR UPDATE
  USING  (clinic_id = get_my_clinic_id())
  WITH CHECK (clinic_id = get_my_clinic_id());

CREATE POLICY patient_backgrounds_delete ON patient_backgrounds
  FOR DELETE
  USING (clinic_id = get_my_clinic_id());


-- ─── ROLLBACK REFERENCE ───────────────────────────────────────────────────────
-- Policies originales (predicado indirecto), conservadas aquí para referencia:
--
-- SELECT  USING (patient_id IN (
--           SELECT id FROM profiles WHERE clinic_id = get_my_clinic_id()))
--
-- INSERT  WITH CHECK (patient_id IN (
--           SELECT id FROM profiles WHERE clinic_id = get_my_clinic_id()))
--
-- UPDATE  USING      (patient_id IN (
--           SELECT id FROM profiles WHERE clinic_id = get_my_clinic_id()))
--         WITH CHECK (patient_id IN (
--           SELECT id FROM profiles WHERE clinic_id = get_my_clinic_id()))
--
-- DELETE  USING (patient_id IN (
--           SELECT id FROM profiles WHERE clinic_id = get_my_clinic_id()))
