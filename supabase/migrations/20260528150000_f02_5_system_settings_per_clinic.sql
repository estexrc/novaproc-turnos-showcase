-- F02.5: Convertir system_settings de singleton global a per-clinic.
-- Hoy existe 1 fila (id=1, sin clinic_id). Se asigna a la primera clínica existente.
-- Cada clínica tendrá su propia fila via UNIQUE(clinic_id).
-- RLS vieja: "Admins gestionan ajustes" — global, sin tenant, sin WITH CHECK.
-- RLS nueva: SELECT por tenant (todos los roles); ALL por tenant solo ADMIN/OWNER.

-- ─── 1. Agregar columna (IF NOT EXISTS para idempotencia) ──────────────────────
ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS clinic_id uuid REFERENCES clinics(id);

-- ─── 2. Backfill: asignar id=1 a la primera clínica existente ─────────────────
UPDATE system_settings
SET    clinic_id = (SELECT id FROM clinics ORDER BY created_at ASC LIMIT 1)
WHERE  id = 1
  AND  clinic_id IS NULL;

-- ─── 3. Guard anti-NULL — aborta si el backfill quedó incompleto ──────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM system_settings WHERE clinic_id IS NULL) THEN
    RAISE EXCEPTION 'Backfill incompleto: system_settings con clinic_id NULL';
  END IF;
END $$;

-- ─── 4. SET NOT NULL ──────────────────────────────────────────────────────────
ALTER TABLE system_settings
  ALTER COLUMN clinic_id SET NOT NULL;

-- ─── 5. UNIQUE(clinic_id) (idempotente vía pg_constraint) ─────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE  conname    = 'system_settings_clinic_id_key'
      AND  conrelid   = 'system_settings'::regclass
  ) THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_clinic_id_key UNIQUE (clinic_id);
  END IF;
END $$;

-- ─── 6. Índice ────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_system_settings_clinic_id
  ON system_settings(clinic_id);

-- ─── 7. Reescritura de RLS ────────────────────────────────────────────────────

-- 7a. Drop policy vieja (nombre con espacios, global sin tenant)
DROP POLICY IF EXISTS "Admins gestionan ajustes" ON system_settings;

-- 7b. Drop policies nuevas también (idempotencia: re-ejecución no falla)
DROP POLICY IF EXISTS system_settings_select ON system_settings;
DROP POLICY IF EXISTS system_settings_manage ON system_settings;

-- 7c. SELECT: cualquier rol autenticado de la clínica puede leer su config
--     (Profesionales.jsx necesita commission_percentage, entre otros)
CREATE POLICY system_settings_select ON system_settings
  FOR SELECT
  USING (clinic_id = get_my_clinic_id());

-- 7d. ALL para gestión: solo ADMIN/OWNER del mismo tenant, con WITH CHECK explícito
CREATE POLICY system_settings_manage ON system_settings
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
-- Policy original reemplazada (no ejecutar):
--
-- "Admins gestionan ajustes" (ALL):
--   USING (get_my_role() = 'ADMIN')
--   WITH CHECK (null)  ← sin tenant, sin WITH CHECK — global e insegura
