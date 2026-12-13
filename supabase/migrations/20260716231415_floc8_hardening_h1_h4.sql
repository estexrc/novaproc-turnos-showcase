-- =====================================================================
-- F-LOCATIONS FLOC.8 — Hardening pre-merge: absorbe H1 y H4 del audit
-- post-feature (docs/audits/AUDIT-POST-F-LOCATIONS.md §4.1 y §1.4).
-- (H2 — formato del eslabón 1 en el modal "Detalle de Cita" — es frontend
-- puro y se corrige en src/views/Calendario.jsx, no acá.)
--
-- H1 (medio, §4.1): el eslabón 3 de la cadena de fallback D14
--   (clinics.address) era INALCANZABLE bajo sesión PACIENTE: la única
--   policy SELECT de clinics del tenant ("Usuarios ven su propia clinica",
--   FRLS_01 20260604121313:111-114) usa get_staff_clinic_id(), que retorna
--   NULL para PACIENTE por su filtro role <> 'PACIENTE'. El fetch de
--   Reservar.jsx / DashboardPaciente.jsx usa .maybeSingle() → data: null
--   SIN error → el portal degrada a "Sin lugar registrado" mientras el
--   email del MISMO turno sí muestra clinics.address (divergencia entre
--   consumidores de la misma cadena). Misma clase de bug que el precedente
--   D18 de F-TURNO-DUR (RLS que ciega al frontend sin señal); anticipado
--   por el comentario de FRLS_01 L107-109 ("paciente pierde acceso a datos
--   institucionales... a verificar si el portal necesita una policy SELECT
--   explícita").
--   Remediación: opción 1 del audit (decisión del Arquitecto — policy, no
--   RPC): SELECT aditiva calcada del molde schedules_select_patient
--   (FRLS_01:392-399), patrón dual user_id/id = auth.uid() para cubrir
--   tanto el flujo de producción como el caso seed.
--
-- H4 (bajo, §1.4): set_default_location (FLOC.4b, 20260716160337) quedó
--   sin REVOKE/GRANT explícitos — EXECUTE default de Postgres a PUBLIC.
--   Inocuo en efecto (SECURITY INVOKER + RLS locations_manage + guard
--   get_staff_clinic_id), pero diverge de la convención de hardening del
--   repo. Se alinea al molde guardar_agenda_medico
--   (20260630195400_twriteintegrity_p1_1a:109-110).
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) H1 — clinics_select_patient (aditiva: no toca "Usuarios ven su
--    propia clinica" ni "Superadmin todo clinicas")
-- ---------------------------------------------------------------------
CREATE POLICY "clinics_select_patient" ON public.clinics
  FOR SELECT
  USING (
    id IN (
      SELECT clinic_id FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    )
  );

COMMENT ON POLICY "clinics_select_patient" ON public.clinics IS
  'FLOC.8 (H1, AUDIT-POST-F-LOCATIONS §4.1): habilita el eslabón 3 de la '
  'cadena D14 (clinics.address) bajo sesión PACIENTE — antes inalcanzable '
  'porque "Usuarios ven su propia clinica" usa get_staff_clinic_id() (NULL '
  'para PACIENTE) y .maybeSingle() lo silenciaba, precedente D18 de '
  'F-TURNO-DUR. Molde schedules_select_patient (patrón dual user_id/id).';

-- ---------------------------------------------------------------------
-- 2) H4 — grants explícitos de set_default_location, molde
--    guardar_agenda_medico
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.set_default_location(uuid, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.set_default_location(uuid, uuid) TO authenticated;

-- ── Post-guards (estilo del repo): la policy quedó creada y los grants
--    quedaron como la convención manda ─────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'clinics'
      AND policyname = 'clinics_select_patient'
  ) THEN
    RAISE EXCEPTION 'FLOC.8: falta la policy clinics_select_patient en public.clinics';
  END IF;

  IF has_function_privilege('anon', 'public.set_default_location(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FLOC.8: anon NO debería tener EXECUTE sobre set_default_location';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.set_default_location(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FLOC.8: authenticated debería tener EXECUTE sobre set_default_location';
  END IF;
END $$;

COMMIT;
