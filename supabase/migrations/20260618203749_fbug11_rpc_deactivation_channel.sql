BEGIN;

CREATE OR REPLACE FUNCTION public.desactivar_perfil(p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_caller_role text; v_caller_clinic uuid; v_caller_active boolean;
  v_is_superadmin boolean;
  v_target_role text; v_target_clinic uuid; v_target_deactivated timestamptz;
  v_active_owners int;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  SELECT role, clinic_id, (deactivated_at IS NULL)
    INTO v_caller_role, v_caller_clinic, v_caller_active
  FROM public.profiles WHERE id = v_caller;
  IF NOT FOUND OR v_caller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Caller inactivo o inexistente';
  END IF;

  v_is_superadmin := (v_caller_role = 'superadmin');
  IF NOT (v_is_superadmin OR v_caller_role IN ('ADMIN','OWNER')) THEN
    RAISE EXCEPTION 'Sin permiso para deshabilitar usuarios';
  END IF;

  IF p_profile_id = v_caller THEN
    RAISE EXCEPTION 'No podés deshabilitarte a vos mismo';
  END IF;

  SELECT role, clinic_id, deactivated_at
    INTO v_target_role, v_target_clinic, v_target_deactivated
  FROM public.profiles WHERE id = p_profile_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Perfil inexistente'; END IF;

  IF NOT v_is_superadmin AND v_caller_clinic IS DISTINCT FROM v_target_clinic THEN
    RAISE EXCEPTION 'El perfil no pertenece a tu clínica';
  END IF;

  IF v_target_deactivated IS NOT NULL THEN RETURN; END IF;

  IF v_target_role = 'OWNER' THEN
    SELECT count(*) INTO v_active_owners FROM public.profiles
    WHERE clinic_id = v_target_clinic AND role = 'OWNER' AND deactivated_at IS NULL;
    IF v_active_owners <= 1 THEN
      RAISE EXCEPTION 'No podés deshabilitar al único OWNER activo de la clínica';
    END IF;
  END IF;

  UPDATE public.profiles SET deactivated_at = now(), deactivated_by = v_caller
  WHERE id = p_profile_id;
END; $$;

CREATE OR REPLACE FUNCTION public.reactivar_perfil(p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_caller_role text; v_caller_clinic uuid; v_caller_active boolean;
  v_is_superadmin boolean;
  v_target_clinic uuid; v_target_deactivated timestamptz;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;

  SELECT role, clinic_id, (deactivated_at IS NULL)
    INTO v_caller_role, v_caller_clinic, v_caller_active
  FROM public.profiles WHERE id = v_caller;
  IF NOT FOUND OR v_caller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Caller inactivo o inexistente';
  END IF;

  v_is_superadmin := (v_caller_role = 'superadmin');
  IF NOT (v_is_superadmin OR v_caller_role IN ('ADMIN','OWNER')) THEN
    RAISE EXCEPTION 'Sin permiso para reactivar usuarios';
  END IF;

  SELECT clinic_id, deactivated_at INTO v_target_clinic, v_target_deactivated
  FROM public.profiles WHERE id = p_profile_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Perfil inexistente'; END IF;

  IF NOT v_is_superadmin AND v_caller_clinic IS DISTINCT FROM v_target_clinic THEN
    RAISE EXCEPTION 'El perfil no pertenece a tu clínica';
  END IF;

  IF v_target_deactivated IS NULL THEN RETURN; END IF;

  UPDATE public.profiles SET deactivated_at = NULL, deactivated_by = NULL
  WHERE id = p_profile_id;
END; $$;

REVOKE ALL ON FUNCTION public.desactivar_perfil(uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.reactivar_perfil(uuid)  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.desactivar_perfil(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reactivar_perfil(uuid)  TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_deactivation_channel()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
      OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by)
     AND current_user IN ('authenticated','anon') THEN
    RAISE EXCEPTION 'deactivated_at/deactivated_by solo se modifican vía desactivar_perfil/reactivar_perfil';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_enforce_deactivation_channel ON public.profiles;
CREATE TRIGGER trg_enforce_deactivation_channel
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_deactivation_channel();

COMMIT;
