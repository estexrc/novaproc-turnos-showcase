-- P3 fase CONTRACT — DROP de la RPC huérfana reasignar_usuario_clinica
--   + limpieza del mensaje stale del trigger enforce_profile_identity_channel.
-- Origen: la función se creó en 20260623120000_FHOTFIXAUTHZ como canal admin
-- de reasignación de clínica del superadmin. Su único caller (SuperAdmin.jsx:103)
-- fue eliminado en F05.3b y el front nuevo de F05 (sin callers) ya está en prod.
-- Re-verificado AS-IS 2026-06-25: cero callers vivos (front / Edge Functions /
-- otras RPC / triggers); ningún objeto depende de ella → DROP simple seguro.
--
-- ALCANCE ESTRICTO:
--   1) DROP de reasignar_usuario_clinica(uuid, uuid, text).
--   2) CREATE OR REPLACE de la FUNCIÓN del trigger enforce_profile_identity_channel
--      para quitar de su mensaje de error la mención a reasignar_usuario_clinica
--      (que esta misma migración dropea → quedaría como referencia colgada).
--      Se cambia ÚNICAMENTE el string del RAISE: la lógica del trigger (qué
--      columnas chequea — role/clinic_id —, el WHEN current_user, el RETURN)
--      queda BYTE-IDÉNTICA a FHOTFIXAUTHZ. La defensa permanece intacta:
--      sigue bloqueando cambios de role/clinic_id por canal cliente.
-- NO se toca el binding del trigger (trg_enforce_profile_identity_channel sobre
-- profiles) ni actualizar_rol_staff ni ninguna otra función/policy de FHOTFIXAUTHZ.
-- Los GRANTs de reasignar_usuario_clinica se eliminan con ella (parte de su ACL).
--
-- Idempotente (IF EXISTS / CREATE OR REPLACE) y transaccional (BEGIN/COMMIT).

BEGIN;

-- 1) DROP de la RPC huérfana.
DROP FUNCTION IF EXISTS public.reasignar_usuario_clinica(uuid, uuid, text);

-- 2) Refresco del mensaje del trigger: idéntico a FHOTFIXAUTHZ salvo el string
--    del RAISE (sin nombrar la función ya dropeada). SECURITY INVOKER y
--    search_path = '' se preservan tal cual el original.
CREATE OR REPLACE FUNCTION public.enforce_profile_identity_channel()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (NEW.role IS DISTINCT FROM OLD.role
      OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id)
     AND current_user IN ('authenticated','anon') THEN
    RAISE EXCEPTION 'role/clinic_id solo se modifican vía canal administrativo, no por canal cliente';
  END IF;
  RETURN NEW;
END; $$;

COMMIT;
