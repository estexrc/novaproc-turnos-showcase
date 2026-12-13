-- AUDIT-EXT.1b — Fix correctivo de health_insurances RLS.
--
-- La policy health_insurances_select_linked (migración 20260612134419) era un
-- no-op: el predicado EXISTS(perfil propio) es TRUE para cualquier autenticado,
-- porque el trigger on_auth_user_created crea el perfil en el mismo signup. La
-- prueba estilo-uruguayo en PROD (AUDIT-EXT-post-fix.md) confirmó la fuga: una
-- cuenta drive-by leía las 108 obras sociales (esperado 0). El falso negativo
-- en la validación local previa se debió a que health_insurances estaba VACÍA
-- en el seed, así que el predicado roto nunca se ejerció contra datos.
--
-- Fix: discriminar "usuario asentado" — el perfil del caller debe tener clínica
-- asignada (staff) o identidad verificada (user_id seteado). Una cuenta
-- drive-by recién registrada (clinic_id NULL y user_id NULL) queda excluida.
--
-- Solo toca health_insurances. doctors y medications NO se tocan.
-- LOCAL-applied en F-HOTFIX-AUDIT-EXT; apply a remote en prompt posterior.

BEGIN;

DROP POLICY IF EXISTS health_insurances_select_linked ON public.health_insurances;

DROP POLICY IF EXISTS health_insurances_select_settled ON public.health_insurances;
CREATE POLICY health_insurances_select_settled
  ON public.health_insurances FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles
    WHERE (id = auth.uid() OR user_id = auth.uid())
      AND (clinic_id IS NOT NULL OR user_id IS NOT NULL)
  ));

COMMIT;
