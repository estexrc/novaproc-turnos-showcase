-- =====================================================================
-- T-AVATAR-LIMITS — allowed_mime_types en bucket `avatars`
-- =====================================================================
-- Hoy el bucket acepta cualquier MIME type (allowed_mime_types = NULL,
-- ver 20260619123000_FSECAUDIT5_avatars_ownership.sql). Esta migración
-- restringe a nivel bucket (barrera server-side, independiente de la
-- validación client-side en DashboardPaciente.jsx) a los 3 tipos de
-- imagen que el flujo de subida efectivamente produce tras compresión.
--
-- file_size_limit se mantiene en 2097152 (2 MB) — no se toca acá.
--
-- Idempotente por naturaleza: UPDATE sobre una fila existente, mismo
-- resultado si se corre más de una vez.
-- =====================================================================

UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'avatars';

-- ---------------------------------------------------------------------
-- SELECT: falta en el trío de ownership (F-SEC-AUDIT.5) — upsert (usado
-- por el refactor de handleAvatarUpload) requiere SELECT además de
-- INSERT/UPDATE, porque ON CONFLICT + RETURNING necesita leer la fila
-- para decidir si inserta o actualiza. Sin esta policy, el upsert fallaba
-- con 42501 (permission denied) aunque INSERT/UPDATE estuvieran cubiertos.
-- Mismo nombre y condición que el resto del trío (ownership por carpeta).
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Pacientes pueden ver sus avatares" ON storage.objects;

CREATE POLICY "Pacientes pueden ver sus avatares"
ON storage.objects FOR SELECT TO authenticated
USING ((bucket_id = 'avatars') AND ((storage.foldername(name))[1] = (auth.uid())::text));
