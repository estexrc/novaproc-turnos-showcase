-- =====================================================================
-- F-SEC-AUDIT.5 / F-AVATAR-OWNERSHIP — ownership en policies de avatars
-- =====================================================================
-- tech-debt #23. Origen: FDE_04 (20260604154051) portó las 3 policies del
-- bucket `avatars` sin ownership — solo filtraban bucket_id='avatars', TO
-- authenticated, de modo que cualquier usuario autenticado podía
-- actualizar/borrar el avatar de otro.
--
-- Fix: exigir que el primer segmento del path sea el auth.uid() del caller.
-- El front ahora sube a <auth.uid()>/<file>, así que
--   (storage.foldername(name))[1] = auth.uid()::text
-- acota cada operación al dueño del objeto.
--
-- El bucket `avatars` sigue siendo PUBLIC (lectura libre) — NO se agrega
-- policy de SELECT, es intencional.
--
-- Idempotente: DROP POLICY IF EXISTS antes de cada CREATE. Nombres EXACTOS
-- conservados (mismos de FDE_04).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Bucket avatars — blanqueo de drift
-- ---------------------------------------------------------------------
-- El bucket `avatars` se creó vía Supabase Dashboard (PUBLIC, 2 MB) y nunca
-- quedó trackeado en migración: FDE_04 portó las policies pero no el bucket,
-- por lo que en LOCAL no existía (upload daba 404 "Bucket not found").
-- ON CONFLICT DO NOTHING → en prod es no-op (el bucket ya existe y conserva su
-- config actual); en local lo crea, restaurando reproducibilidad.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 2097152, NULL)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------
-- INSERT: Pacientes pueden subir avatares
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Pacientes pueden subir avatares" ON storage.objects;

CREATE POLICY "Pacientes pueden subir avatares"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'::text
    AND (storage.foldername(name))[1] = auth.uid()::text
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
    bucket_id = 'avatars'::text
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'avatars'::text
    AND (storage.foldername(name))[1] = auth.uid()::text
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
    bucket_id = 'avatars'::text
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
