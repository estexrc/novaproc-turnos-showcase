BEGIN;

-- ============================================================
-- HOTFIX-SEC.3 — H-06: get_my_role() sin OR dual
-- Razón: el patrón `id = auth.uid() OR user_id = auth.uid()` es
-- código muerto (staff siempre tiene id = user_id) y vector de
-- confusión para policies futuras. Remover el OR cierra el footgun.
-- Análisis de impacto: docs/audits/AUDIT-A-data-exposure.md H-06
-- Preflight: get_user_role ya estaba correcta (sin OR); sin callers
-- en frontend ni Edge Functions.
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO ''
AS $function$
  SELECT role FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$function$;

COMMIT;
