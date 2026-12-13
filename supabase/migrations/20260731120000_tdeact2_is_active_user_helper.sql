-- =====================================================================
-- T-DEACTIVATION-ENFORCEMENT — tarjeta .2 (D1 + D2)
-- Helper canónico "usuario activo": is_active_user()
-- =====================================================================
-- Responde una sola pregunta ("¿este usuario está activo?"), sin
-- semántica de rol ni de clínica — eso lo resuelven get_my_role() y
-- get_staff_clinic_id(), que esta feature deliberadamente no reusa
-- (D2: forzar esas semánticas ahí introduciría acoplamiento que las
-- policies del alcance D8-A no necesitan).
--
-- Fail-closed no negociable: NUNCA devuelve NULL. Sin sesión → FALSE.
-- Sin perfil asociado → FALSE. deactivated_at NOT NULL → FALSE. Este es
-- el motivo de crear un helper nuevo en vez de reusar get_my_role():
-- ese devuelve NULL para un desactivado, y toda policy restrictiva de
-- la forma `get_my_role() IS DISTINCT FROM 'ROL'` evalúa
-- `NULL IS DISTINCT FROM 'ROL'` → TRUE → se apaga sola (mecanismo raíz
-- documentado en docs/features/active/T-DEACTIVATION-ENFORCEMENT.md §2).
--
-- SECURITY DEFINER + search_path fijo: mismo patrón que los 8 helpers
-- existentes (get_my_role/get_staff_clinic_id/etc., F-BUG11/FRLS_01) —
-- necesario para que una policy sobre la propia `profiles` pueda usar
-- este helper sin recursión infinita (42P17).
--
-- Identidad resuelta por (user_id = auth.uid() OR id = auth.uid()) para
-- cubrir el patrón dual post-F01: pacientes precargados vinculados vía
-- `user_id` (su `id` original queda distinto), pacientes autoservicio y
-- todo el staff con `id = auth.uid()` directo (checklist de diseño RLS,
-- tech-debt-md.md #25).
--
-- 100% aditiva: no toca ninguna policy existente. Aplicar el helper al
-- Grupo D8-A es la tarjeta .4; partir la policy de médico en
-- `appointments` es la .5 — ninguna de las dos es esta tarjeta.
--
-- CORRECCIÓN (2026-07-31, pre-aplicación — esta migración nunca se
-- promovió a ningún remoto, se edita en vez de parchear con una nueva):
-- la versión original resolvía con `LIMIT 1` sin `ORDER BY` sobre una
-- WHERE que puede matchear más de una fila (patrón dual `user_id`/`id`).
-- Sin orden determinístico, ante dos filas coincidentes con
-- `deactivated_at` distinto, el motor puede devolver la fila ACTIVA y
-- dejar pasar a un usuario desactivado — falla ABIERTO en una función
-- cuyo eje declarado es fallar cerrado. Reescrita con `bool_or` para que
-- alcance con que EXISTA una fila coincidente desactivada para devolver
-- FALSE, sin importar cuántas otras filas coincidentes estén activas.
--
-- Garantía contingente (hallazgo del barrido, ver
-- docs/audits/AUDIT-ANON-EXECUTE-SWEEP.md PARTE 1-c): hoy no es posible
-- que dos filas de `profiles` matcheen el mismo `auth.uid()` — pero esa
-- imposibilidad NO nace de una constraint con nombre, nace de que
-- `handle_new_user()` setea `id = user_id = new.id` en el mismo INSERT
-- para todo signup no-paciente, lo que ocupa el dominio `user_id` para
-- ese valor y bloquea cualquier otra fila que intente reclamarlo
-- (`idx_profiles_user_id`, único parcial). Si `handle_new_user()` cambia
-- ese comportamiento, la garantía se cae, sin que nada la reemplace hoy.
-- El `bool_or` de abajo es lo que hace que, llegado ese día, no haga
-- falta tocar esta función: ya es correcta con 0, 1 o N filas
-- coincidentes. Deuda registrada en tech-debt-md.md #126 (elevar la
-- garantía a constraint declarada, o documentarla formalmente donde vive
-- la lógica — ninguna de las dos corresponde a esta tarjeta).
-- =====================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT COALESCE(
    (
      SELECT NOT bool_or(deactivated_at IS NOT NULL)
      FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    ),
    false
  );
$function$;

-- REVOKE explícito de `anon` (no solo PUBLIC): las ALTER DEFAULT PRIVILEGES del
-- baseline (00000000000000_baseline_pre_f01.sql) conceden EXECUTE a anon/
-- authenticated/service_role en toda función nueva de public por defecto, antes
-- de que corra este REVOKE — sin nombrar `anon` explícitamente, el default ACL
-- deja el grant vivo pese al REVOKE ALL FROM PUBLIC.
REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;

COMMIT;
