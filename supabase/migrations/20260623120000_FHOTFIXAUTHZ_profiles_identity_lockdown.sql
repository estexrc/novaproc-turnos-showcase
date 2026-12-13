-- =====================================================================
-- F-HOTFIX-AUTHZ .2a — CRIT-2: lockdown de identidad en profiles
-- =====================================================================
-- CRIT-2 (auditoría .0/.0b): `authenticated` tiene GRANT UPDATE de tabla
-- sobre TODAS las columnas de profiles y la policy self-UPDATE no restringe
-- columnas. Vectores derivados:
--   V1: un cliente authenticated cambia su PROPIO role/clinic_id por PATCH
--       directo a profiles (escalada self / salto de tenant).
--   V2: un ADMIN setea role='superadmin' a OTRA fila de su clínica por PATCH
--       directo (el Zod ADMIN/RECEPCIONISTA es solo de UI; el canal acepta
--       cualquier valor).
--   V3: edición LEGÍTIMA de role del staff (ADMIN cambia ADMIN<->RECEPCIONISTA
--       de otro) que hoy viaja por canal cliente — hay que PRESERVARLA.
--
-- Estrategia (mismo patrón que desactivar_perfil + enforce_deactivation_channel):
--   A) Trigger BEFORE UPDATE que bloquea cambios de role/clinic_id cuando el
--      canal es authenticated/anon (cierra V1 y V2).
--   B) RPC SECURITY DEFINER para la mutación legítima de role del staff (V3).
--   C) RPC SECURITY DEFINER para la reasignación de clínica del superadmin.
-- Las RPCs corren como definer (owner postgres) → current_user no es
-- authenticated/anon → quedan exentas del trigger.
--
-- EXPAND-ONLY: no dropea ni altera columnas. Idempotente.
-- NO toca enforce_deactivation_channel ni su trigger; este es adicional.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- A) Trigger de canal: bloquea role/clinic_id por canal cliente (V1, V2)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_profile_identity_channel()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (NEW.role IS DISTINCT FROM OLD.role
      OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id)
     AND current_user IN ('authenticated','anon') THEN
    RAISE EXCEPTION 'role/clinic_id solo se modifican vía canal administrativo (actualizar_rol_staff / reasignar_usuario_clinica)';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_enforce_profile_identity_channel ON public.profiles;
CREATE TRIGGER trg_enforce_profile_identity_channel
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_identity_channel();

-- ---------------------------------------------------------------------
-- B) RPC canal administrativo: cambio de rol del staff (V3)
--    Caller = auth.uid(). Lee role/clinic_id de caller y target con SELECT
--    directo y qualified a public.profiles.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.actualizar_rol_staff(p_target_id uuid, p_nuevo_rol text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_caller        uuid := auth.uid();
  v_caller_role   text;
  v_caller_clinic uuid;
  v_target_role   text;
  v_target_clinic uuid;
BEGIN
  SELECT role, clinic_id INTO v_caller_role, v_caller_clinic
  FROM public.profiles WHERE id = v_caller;

  -- 1. role del caller in {ADMIN, OWNER}
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('ADMIN','OWNER') THEN
    RAISE EXCEPTION 'Solo ADMIN/OWNER pueden cambiar roles';
  END IF;

  -- 2. no puede cambiarse el propio rol
  IF p_target_id = v_caller THEN
    RAISE EXCEPTION 'No podés cambiar tu propio rol';
  END IF;

  -- 3. nuevo rol permitido por este canal
  IF p_nuevo_rol IS NULL OR p_nuevo_rol NOT IN ('ADMIN','RECEPCIONISTA') THEN
    RAISE EXCEPTION 'Rol no permitido por este canal';
  END IF;

  -- 4. el target pertenece a la clínica del caller
  SELECT role, clinic_id INTO v_target_role, v_target_clinic
  FROM public.profiles WHERE id = p_target_id;

  IF v_target_clinic IS DISTINCT FROM v_caller_clinic THEN
    RAISE EXCEPTION 'El usuario no pertenece a tu clínica';
  END IF;

  -- 5. el rol ACTUAL del target también debe ser gobernable por este canal
  --    (evita que un ADMIN degrade al OWNER de su clínica — toma de poder).
  IF v_target_role IS NULL OR v_target_role NOT IN ('ADMIN','RECEPCIONISTA') THEN
    RAISE EXCEPTION 'No podés cambiar el rol de este usuario por este canal';
  END IF;

  UPDATE public.profiles
  SET role = p_nuevo_rol, updated_at = now()
  WHERE id = p_target_id;
END; $$;

REVOKE EXECUTE ON FUNCTION public.actualizar_rol_staff(uuid, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.actualizar_rol_staff(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------
-- C) RPC canal administrativo: reasignación de clínica del superadmin
--    Replica SuperAdmin.jsx:101 agregando solo el gate de caller.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reasignar_usuario_clinica(p_target_id uuid, p_clinic_id uuid, p_rol text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo superadmin';
  END IF;

  UPDATE public.profiles
  SET clinic_id = p_clinic_id, role = p_rol, updated_at = now()
  WHERE id = p_target_id;
END; $$;

REVOKE EXECUTE ON FUNCTION public.reasignar_usuario_clinica(uuid, uuid, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.reasignar_usuario_clinica(uuid, uuid, text) TO authenticated;

COMMIT;
