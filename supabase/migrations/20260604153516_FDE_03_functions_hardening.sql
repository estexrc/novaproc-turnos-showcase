-- =====================================================================
-- FDE_03 — Functions hardening
-- =====================================================================
-- Reconcilia 4 hallazgos del audit FDE.1 (docs/features/F-DRIFT-EXTENDED/
-- audit/FDE1-audit-report.md):
--   B1: has_admin_role en LOCAL referenciaba `profiles` sin cualificar
--       (con SET search_path='' → bug latente). Alinear a versión remote.
--   B2: has_clinical_role idem.
--   D1: get_my_role tenía orden de OR invertido entre lados. Alinear al
--       canónico (remote): id = auth.uid() OR user_id = auth.uid().
--   D2: is_invitation_status_upgrade no tenía SET search_path='' en LOCAL.
--       Alinear a remote.
--
-- Estrategia: CREATE OR REPLACE FUNCTION con definición canónica de remote.
-- No-op en remote (ya está). Idempotente.
--
-- Generado durante F-DRIFT-EXTENDED, branch feat/F-DRIFT-EXTENDED.
-- =====================================================================

-- ---------------------------------------------------------------------
-- B1: has_admin_role
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_admin_role()
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles
     WHERE id = auth.uid()
       AND role IN ('ADMIN', 'OWNER', 'superadmin')
  );
$$;

-- ---------------------------------------------------------------------
-- B2: has_clinical_role
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_clinical_role()
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles
     WHERE id = auth.uid()
       AND role IN ('MEDICO', 'OWNER', 'superadmin')
  );
$$;

-- ---------------------------------------------------------------------
-- D1: get_my_role
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_role()
  RETURNS text
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() OR user_id = auth.uid() LIMIT 1;
$$;

-- ---------------------------------------------------------------------
-- D2: is_invitation_status_upgrade
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_invitation_status_upgrade(current_status text, new_status text)
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  SET search_path = ''
AS $$
  SELECT CASE
    WHEN current_status IN ('bounced','complained','failed') THEN false
    WHEN current_status = new_status THEN false
    WHEN current_status = 'pending' AND new_status IN ('sent','delivered','bounced','complained','failed') THEN true
    WHEN current_status = 'sent'    AND new_status IN ('delivered','bounced','complained','failed') THEN true
    WHEN current_status = 'delivered' AND new_status IN ('bounced','complained','failed') THEN true
    ELSE false
  END;
$$;
