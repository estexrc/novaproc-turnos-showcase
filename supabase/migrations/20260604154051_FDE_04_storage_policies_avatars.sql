-- =====================================================================
-- FDE_04 — Storage policies sync: avatares de paciente
-- =====================================================================
-- Porta a LOCAL las 3 policies que existían solo en REMOTE para el
-- bucket `avatars` (presumiblemente creadas a mano vía Supabase Dashboard
-- en etapa temprana del proyecto).
--
-- El bucket `avatars` es PUBLIC bucket (toggle ON en Dashboard) — no hay
-- SELECT policy intencionalmente, acceso de lectura libre.
--
-- Operaciones cubiertas:
--   - INSERT: pacientes pueden subir su avatar
--   - UPDATE: pacientes pueden actualizar su avatar
--   - DELETE: pacientes pueden borrar su avatar
--
-- Idempotente: DROP POLICY IF EXISTS antes de cada CREATE.
-- No-op en remote (las policies ya existen).
--
-- Origen: audit FDE.1, ver docs/features/F-DRIFT-EXTENDED/audit/
--         storage-policies-remote.csv
-- =====================================================================

-- ---------------------------------------------------------------------
-- INSERT: Pacientes pueden subir avatares
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Pacientes pueden subir avatares" ON storage.objects;

CREATE POLICY "Pacientes pueden subir avatares"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (bucket_id = 'avatars'::text)
  );

-- ---------------------------------------------------------------------
-- UPDATE: Pacientes pueden actualizar sus avatares
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Pacientes pueden actualizar sus avatares" ON storage.objects;

CREATE POLICY "Pacientes pueden actualizar sus avatares"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    (bucket_id = 'avatars'::text)
  );

-- ---------------------------------------------------------------------
-- DELETE: Pacientes pueden borrar sus avatares
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Pacientes pueden borrar sus avatares" ON storage.objects;

CREATE POLICY "Pacientes pueden borrar sus avatares"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    (bucket_id = 'avatars'::text)
  );
