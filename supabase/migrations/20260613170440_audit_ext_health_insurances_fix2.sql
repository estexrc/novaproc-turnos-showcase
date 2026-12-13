-- AUDIT-EXT.1c — Fix REAL de health_insurances RLS: discriminador clinic_id.
--
-- El fix .1b (health_insurances_select_settled, migración 20260613160812) usaba
-- el predicado (clinic_id IS NOT NULL OR user_id IS NOT NULL). Falló en PROD:
-- el re-test uruguayo devolvió tot=108. Causa: el trigger de signup
-- (handle_new_user, rama staff — ver R4 de AUDIT-IDENTITY) setea user_id = id
-- para cuentas sin metadata de rol. Una cuenta drive-by tiene user_id SETEADO y
-- clinic_id NULL, así que la rama user_id la dejaba pasar → no-op de nuevo.
--
-- La única señal que separa "usuario asentado" de drive-by es clinic_id:
--   * staff: clinic_id asignado al crearlo.
--   * paciente verificado: clinic_id pre-cargado por el admin en el alta.
--   * drive-by: clinic_id NULL siempre (user_id se setea solo, no discrimina).
--
-- Fix: predicado SOLO clinic_id IS NOT NULL. Se elimina la rama user_id.
--
-- Solo toca health_insurances. doctors, medications y el trigger handle_new_user
-- NO se tocan. LOCAL-applied en F-HOTFIX-AUDIT-EXT; apply a remote en prompt posterior.

BEGIN;

DROP POLICY IF EXISTS health_insurances_select_settled ON public.health_insurances;

DROP POLICY IF EXISTS health_insurances_select_clinic ON public.health_insurances;
CREATE POLICY health_insurances_select_clinic
  ON public.health_insurances FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles
    WHERE (id = auth.uid() OR user_id = auth.uid())
      AND clinic_id IS NOT NULL
  ));

COMMIT;
