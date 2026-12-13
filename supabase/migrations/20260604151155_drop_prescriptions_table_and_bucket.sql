-- F-DROP-PRESCRIPTIONS DROP.3 (consolidada con DROP.4)
-- Elimina físicamente la funcionalidad de Recetas Médicas del MVP.
-- Decisión: scope queda fuera de MVP por aprobaciones legales, integraciones
-- con farmacias/obras sociales, y alcance del recetario propio (proyecto independiente).
-- Ver docs/features/F-DROP-PRESCRIPTIONS.md sección 2 para razones completas.
--
-- Pre-checks ejecutados en DROP.1:
--   - 0 FKs hacia adentro hacia public.prescriptions
--   - 0 triggers, 0 vistas, 0 RPCs, 0 Edge Functions referenciando la tabla
--   - 0 filas de datos productivos (4 PDFs en bucket son test data)
--   - Frontend desconectado en DROP.2
--
-- NOTA sobre storage: Supabase protege storage.objects con un trigger que bloquea
-- DELETE directo en SQL. La eliminación de objetos + fila del bucket se maneja
-- en DROP.5 via la Storage API (dashboard / supabase.storage.emptyBucket).
-- Esta migración solo dropea las policies de storage (SQL puro) y la tabla.
--
-- NOTA sobre orden: las policies de storage.objects se dropean ANTES que la tabla
-- porque 'prescriptions_clinic_read' referencia public.prescriptions en su USING.

BEGIN;

-- ============================================================================
-- 1) DROP POLICIES DE storage.objects QUE REFERENCIAN EL BUCKET/TABLA
-- ============================================================================
-- Debe preceder al DROP TABLE (dependencia de policy en USING clause).

DO $$
DECLARE
  pol_name text;
BEGIN
  FOR pol_name IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (
        qual ILIKE '%prescriptions%'
        OR with_check ILIKE '%prescriptions%'
        OR policyname ILIKE '%prescription%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol_name);
  END LOOP;
END $$;

-- ============================================================================
-- 2) DROP DE LA TABLA public.prescriptions
-- ============================================================================

-- Drop policies RLS asociadas (idempotente).
-- La policy activa post F-RLS-PATIENT-SCOPING usa get_staff_clinic_id().
DO $$
DECLARE
  pol_name text;
BEGIN
  FOR pol_name IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'prescriptions'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.prescriptions', pol_name);
  END LOOP;
END $$;

-- Drop de la tabla. Sin CASCADE: en DROP.1 se verificó 0 FKs hacia adentro.
-- Si apareciera otra dependencia, la migración falla ruidosamente.
DROP TABLE IF EXISTS public.prescriptions;

-- ============================================================================
-- 3) BUCKET STORAGE: pendiente DROP.5
-- ============================================================================
-- La fila en storage.buckets y los objetos en storage.objects se eliminan
-- en DROP.5 via la Storage API, no por SQL directo.
-- Local: bucket no existe (NO-OP confirmado en DROP.1 audit).
-- Remote: 4 PDFs son test data (sin backup), bucket se vacía y elimina en DROP.5.

COMMIT;
