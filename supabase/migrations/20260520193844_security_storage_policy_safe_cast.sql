-- =====================================================
-- Migración reconstruida desde producción el 2026-05-25.
-- Razón: supabase db pull falló (mismatch de historial).
-- El SQL fue inferido vía inspección MCP del estado real
-- en producción. Efectos verificados, sin colisión con F01.
-- Origen: hardening de seguridad aplicado el 2026-05-20.
-- =====================================================
--
-- Reemplaza la policy prescriptions_clinic_read en storage.objects con un
-- patrón CASE/ELSE false (safe cast). La versión anterior casteaba
-- (replace(name, '.pdf', ''))::uuid directamente, lo que lanzaba excepción
-- si el nombre del objeto no era un UUID válido. El nuevo patrón evalúa
-- el cast solo cuando la regex UUID ya validó el formato.
-- Idempotente vía DROP POLICY IF EXISTS.

DROP POLICY IF EXISTS "prescriptions_clinic_read" ON storage.objects;

CREATE POLICY "prescriptions_clinic_read" ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'prescriptions'
    AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
    AND CASE
          WHEN name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
          THEN (replace(name, '.pdf', ''))::uuid IN (
            SELECT id
            FROM prescriptions
            WHERE clinic_id = get_my_clinic_id()
          )
          ELSE false
        END
  );
