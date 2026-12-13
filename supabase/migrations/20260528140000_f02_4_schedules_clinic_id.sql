-- F02.4: Agregar clinic_id a schedules y corregir RLS rota.
-- Fallas previas: 2 policies SELECT con USING(true) que exponían agendas cross-tenant,
-- y 1 policy ALL sin WITH CHECK que permitía a ADMIN escribir schedules de otra clínica.
-- Backfill: schedules.doctor_id → doctors.id (no vía profiles como en F02.2/F02.3).

-- ─── 1. Agregar columna (IF NOT EXISTS para idempotencia) ──────────────────────
ALTER TABLE schedules
  ADD COLUMN IF NOT EXISTS clinic_id uuid REFERENCES clinics(id);

-- ─── 2. Backfill vía doctors ──────────────────────────────────────────────────
UPDATE schedules s
SET    clinic_id = d.clinic_id
FROM   doctors d
WHERE  d.id = s.doctor_id
  AND  s.clinic_id IS NULL;

-- ─── 3. Guard anti-NULL — aborta si el backfill quedó incompleto ──────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM schedules WHERE clinic_id IS NULL) THEN
    RAISE EXCEPTION 'Backfill incompleto: schedules con clinic_id NULL';
  END IF;
END $$;

-- ─── 4. SET NOT NULL ──────────────────────────────────────────────────────────
ALTER TABLE schedules
  ALTER COLUMN clinic_id SET NOT NULL;

-- ─── 5. Índice ────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_schedules_clinic_id
  ON schedules(clinic_id);

-- ─── 6. Reescritura de RLS ────────────────────────────────────────────────────

-- 6a. Drop policies rotas (nombres originales con espacios)
DROP POLICY IF EXISTS "Admins gestionan schedules"      ON schedules;
DROP POLICY IF EXISTS "Allow authenticated read schedules" ON schedules;
DROP POLICY IF EXISTS "Todos pueden ver agendas"         ON schedules;

-- 6b. Drop políticas nuevas también (idempotencia: re-ejecución no falla)
DROP POLICY IF EXISTS schedules_select  ON schedules;
DROP POLICY IF EXISTS schedules_manage  ON schedules;

-- 6c. SELECT unificado (reemplaza las 2 duplicadas con USING(true))
CREATE POLICY schedules_select ON schedules
  FOR SELECT
  USING (clinic_id = get_my_clinic_id());

-- 6d. ALL para gestión — ADMIN/OWNER mismo tenant, con WITH CHECK explícito
CREATE POLICY schedules_manage ON schedules
  FOR ALL
  USING (
    get_my_role() = ANY(ARRAY['ADMIN', 'OWNER'])
    AND clinic_id = get_my_clinic_id()
  )
  WITH CHECK (
    get_my_role() = ANY(ARRAY['ADMIN', 'OWNER'])
    AND clinic_id = get_my_clinic_id()
  );


-- ─── ROLLBACK REFERENCE ───────────────────────────────────────────────────────
-- Policies originales reemplazadas (no ejecutar):
--
-- "Allow authenticated read schedules" (SELECT):
--   USING (true)   ← exponía todas las clínicas
--
-- "Todos pueden ver agendas" (SELECT):
--   USING (true)   ← duplicada, mismo problema
--
-- "Admins gestionan schedules" (ALL):
--   USING (get_my_role() = ANY(ARRAY['ADMIN','OWNER']))
--   WITH CHECK (null)  ← sin WITH CHECK, permitía escritura cross-tenant
