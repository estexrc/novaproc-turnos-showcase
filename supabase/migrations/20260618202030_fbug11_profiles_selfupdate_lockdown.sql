BEGIN;

-- 1) Consolidar las 2 UPDATE-propias en una sola, endurecida con deactivated_at IS NULL.
--    (eran duplicados funcionales en roles {authenticated} y {public}; un usuario que
--    edita su propia fila siempre está autenticado, anon nunca matchea auth.uid()).
DROP POLICY IF EXISTS "Los usuarios pueden editar su propio perfil" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Usuario activo edita su propio perfil" ON public.profiles;

CREATE POLICY "Usuario activo edita su propio perfil"
ON public.profiles
FOR UPDATE
TO authenticated
USING (((user_id = auth.uid()) OR (id = auth.uid())) AND (deactivated_at IS NULL))
WITH CHECK (((user_id = auth.uid()) OR (id = auth.uid())) AND (deactivated_at IS NULL));

-- 2) Filtrar la staff-update: un staff deshabilitado no debe poder operar sobre perfiles.
DROP POLICY IF EXISTS "Staff can update profiles in their clinic" ON public.profiles;

CREATE POLICY "Staff can update profiles in their clinic"
ON public.profiles
FOR UPDATE
TO public
USING (
  EXISTS (SELECT 1 FROM public.profiles actor
    WHERE ((actor.id = auth.uid()) OR (actor.user_id = auth.uid()))
      AND (actor.role = ANY (ARRAY['ADMIN'::text, 'OWNER'::text, 'RECEPCIONISTA'::text]))
      AND (actor.clinic_id = profiles.clinic_id)
      AND (actor.deactivated_at IS NULL)))
WITH CHECK (
  EXISTS (SELECT 1 FROM public.profiles actor
    WHERE ((actor.id = auth.uid()) OR (actor.user_id = auth.uid()))
      AND (actor.role = ANY (ARRAY['ADMIN'::text, 'OWNER'::text, 'RECEPCIONISTA'::text]))
      AND (actor.clinic_id = profiles.clinic_id)
      AND (actor.deactivated_at IS NULL)));

COMMIT;
