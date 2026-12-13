-- F-BUG9.1: handle_new_user lee NEW.email al insertar en profiles
-- Causa raíz primaria de profiles.email = NULL para staff/medico/owner
-- creados via Edge Function. Trigger AFTER INSERT ON auth.users.
-- Mantiene SECURITY DEFINER, search_path='', ON CONFLICT DO NOTHING.
-- Early return PACIENTE preserva el flujo del audit madre §5.

BEGIN;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- Pacientes se vinculan vía VerificationGate (RPC create_patient pre-pobló email)
  IF (COALESCE(new.raw_user_meta_data->>'role', '') = 'PACIENTE') THEN
    RETURN new;
  END IF;

  INSERT INTO public.profiles (id, full_name, email, role, user_id)
  VALUES (
    new.id,
    new.raw_user_meta_data->>'full_name',
    new.email,
    COALESCE(new.raw_user_meta_data->>'role', 'PACIENTE'),
    new.id
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
END;
$function$;

COMMIT;
