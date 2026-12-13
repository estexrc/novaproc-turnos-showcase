-- ============================================================================
-- Migración: Simplificación a Modelo A puro
-- Fecha: 2026-05-05
-- Tarea: Fix de recursión RLS + ambigüedad PostgREST
--
-- Causa raíz:
--   La tabla consultation_shared_with (creada en Tarea 1 como preparación
--   para Modelo B) introdujo dos problemas:
--     1. Recursión infinita en RLS: la policy de consultations consulta
--        consultation_shared_with, cuya policy consulta consultations.
--        SQL state 42P17 al evaluar SELECT desde rol authenticated.
--     2. PGRST201: PostgREST detecta una relación M2M implícita entre
--        consultations y doctors a través de la tabla puente, ambigüando
--        todo embed doctors(...) desde consultations.
--
-- Decisión de producto:
--   Eliminar la tabla. Sistema queda con Modelo A puro (público o privado
--   del autor). Modelo B se reimplementará en iteración futura con RPCs
--   SECURITY DEFINER en vez de policies que consulten otras tablas.
--
-- Cambios:
--   1. DROP TABLE consultation_shared_with CASCADE.
--      (Esto también elimina la policy csw_author_manages.)
--   2. DROP POLICY consultations_select_with_restriction (versión Tarea 3).
--   3. CREATE POLICY consultations_select_with_restriction (sin Caso 4).
--   4. UPDATE comment de consultations.is_private (sin mencionar Modelo B).
--
-- NO toca:
--   - Policies INSERT y UPDATE de consultations (siguen igual).
--   - Helpers RLS de Tarea 2.
--   - Columnas de consultations (restriction_reason, restricted_at, restricted_by).
-- ============================================================================

BEGIN;

-- 1. Eliminar la tabla puente y su policy ------------------------------------

DROP TABLE IF EXISTS consultation_shared_with CASCADE;

-- 2. Reemplazar la policy SELECT con la versión sin Caso 4 -------------------

DROP POLICY IF EXISTS "consultations_select_with_restriction" ON consultations;

CREATE POLICY "consultations_select_with_restriction"
  ON consultations
  FOR SELECT
  TO authenticated
  USING (
    -- Aislamiento multi-tenant primero (siempre)
    clinic_id = get_my_clinic_id()
    AND (
      -- Caso 1: consulta NO restringida → visible para staff de la clínica
      is_private = false

      -- Caso 2: el que mira es el médico autor (cubre MEDICO y OWNER que la creó)
      OR doctor_id IN (SELECT id FROM doctors WHERE user_id = auth.uid())

      -- Caso 3: el que mira es el paciente dueño (siempre ve lo suyo)
      --         Cubre dualidad de IDs documentada en CONTEXT.md §2.2:
      --         pacientes pre-cargados (profiles.id ≠ auth.uid()) y
      --         pacientes auto-registrados (profiles.id = auth.uid()).
      OR patient_id IN (SELECT id FROM profiles WHERE user_id = auth.uid())
      OR patient_id = auth.uid()

      -- Caso 4 (whitelist M2M): ELIMINADO — Modelo B se hará en iteración futura.

      -- Caso 5: superadmin (acceso global de plataforma)
      OR is_superadmin()
    )
  );

-- 3. Actualizar comment de is_private ----------------------------------------

COMMENT ON COLUMN consultations.is_private IS
  'Si true, la consulta es visible solo para: el médico autor, el paciente, '
  'y superadmin. Modelo A puro. El Modelo B (whitelist explícita de colegas) '
  'se implementará en una iteración futura con arquitectura distinta '
  '(RPCs SECURITY DEFINER en vez de tabla puente con policy recursiva).';

COMMIT;
