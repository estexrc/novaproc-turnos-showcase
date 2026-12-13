-- =====================================================================
-- F09.5c — Empujón pg_net: el encolado dispara el despachador sin latencia
-- =====================================================================
-- Cablea el "teléfono" de la base hacia la Edge Function (feature doc F09 §7,
-- decisión A). Hasta F09.5b las funciones de encolado de F09.1 SOLO insertaban
-- en la cola `appointment_notifications` y las filas quedaban `pending` hasta
-- que alguien invocara `dispatch-notifications`. Acá agregamos el EMPUJÓN: tras
-- encolar, la función dispara un `net.http_post` asincrónico al despachador →
-- el mail sale en el acto, sin esperar al cron.
--
-- EL CRON (F09.5e) ES EL BACKSTOP, NO ESTE EMPUJÓN. Este push es best-effort
-- (camino rápido). Si falla —setting sin cargar, pg_net caído, red inalcanzable—
-- la fila YA quedó encolada (fuente de verdad) y el cron de respaldo la levanta.
-- Por eso el push NO debe propagar excepción al trigger (un push fallido jamás
-- puede abortar el INSERT/UPDATE del turno).
--
-- ─────────────────────────────────────────────────────────────────────
-- CONFIG SIN HARDCODE — URL y secreto se leen de Vault (supabase_vault)
-- ─────────────────────────────────────────────────────────────────────
-- NO se versiona ni la URL del proyecto ni el DISPATCH_SECRET. Se guardan como
-- secretos de Vault y la función los lee por NOMBRE desde `vault.decrypted_secrets`
-- (vista legible SOLO por postgres/service_role — un usuario `authenticated` NO
-- puede leerla, así que el secreto no se filtra). Esta migración solo referencia
-- los NOMBRES 'dispatch_url' / 'dispatch_secret'; los VALORES los carga el
-- Arquitecto en el deploy:
--
--   -- LOCAL (Postgres alcanza la Edge Function vía el alias `kong` de la red docker):
--   select vault.create_secret(
--     'http://kong:8000/functions/v1/dispatch-notifications', 'dispatch_url',
--     'F09.5c URL del despachador');
--   select vault.create_secret(
--     '<DISPATCH_SECRET de test>', 'dispatch_secret',
--     'F09.5c secreto compartido con la Edge Function');
--
--   -- PROD (URL pública del proyecto; MISMO valor que el Edge Function Secret DISPATCH_SECRET):
--   select vault.create_secret(
--     'https://<project-ref>.supabase.co/functions/v1/dispatch-notifications', 'dispatch_url', '...');
--   select vault.create_secret('<DISPATCH_SECRET real>', 'dispatch_secret', '...');
--
--   -- Rotación / cambio de valor: vault.update_secret(<id>, '<nuevo valor>');
--
-- DIFERENCIA LOCAL↔PROD: cambia SOLO el valor de 'dispatch_url' (host interno
-- `kong:8000` en local vs `https://<ref>.supabase.co` en prod). La migración no
-- distingue ambientes: lee el setting que haya. Si 'dispatch_url' no existe, el
-- push se saltea en silencio (tolerante) y el cron es el backstop.
--
-- POR QUÉ VAULT Y NO GUCs (current_setting/app.*): (1) un GUC seteado por
--   ALTER DATABASE es legible por CUALQUIER sesión vía current_setting() → un
--   `authenticated` podría leer el DISPATCH_SECRET (fuga). (2) En este stack el
--   rol `postgres` ni siquiera puede `ALTER DATABASE ... SET app.*` (permission
--   denied; no es superusuario real). Vault funciona con postgres/service_role y
--   no expone el secreto a authenticated.
--
-- COMPLIANCE (Ley 26.529): el body del POST es `{}` — SIN PHI y sin el id de la
--   notificación como dato de autoridad. El despachador no confía en el body:
--   hace su propio claim de TODA la cola pending (F09.5b). El único dato sensible
--   es el header x-dispatch-secret (gate del despachador).
--
-- net.http_post (pg_net 0.20.0) es ASINCRÓNICO: inserta el request en
--   `net.http_request_queue`, retorna un id y el worker de pg_net lo envía
--   DESPUÉS del commit. Si el trigger hace rollback, el request encolado se va
--   con él (no se empuja un encolado que no ocurrió).
--
-- EXPAND-ONLY: CREATE OR REPLACE de funciones existentes + una función helper
--   nueva. No toca la tabla, la RLS, ni los triggers (siguen apuntando a las
--   mismas funciones, ahora con el push). Idempotente. Transaccional.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Helper del empujón: lee config de Vault y dispara el http_post.
--    Best-effort y aislado: cualquier fallo se traga (no rompe el encolado).
--    SECURITY DEFINER (owner postgres) para poder leer vault.decrypted_secrets.
--    Solo lo invocan las funciones de encolado (también definer): al llamarse
--    desde un SECURITY DEFINER, el chequeo de EXECUTE corre como postgres, así
--    que el REVOKE a authenticated no impide el push pero sí bloquea que un
--    cliente lo invoque directo.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_dispatch_notifications()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url    text;
  v_secret text;
BEGIN
  -- URL del despachador desde Vault. Si no está cargada (ej. prod antes de que
  -- el Arquitecto corra create_secret), no empujamos: la fila ya está encolada
  -- y el cron (F09.5e) es el backstop.
  SELECT decrypted_secret INTO v_url
  FROM vault.decrypted_secrets
  WHERE name = 'dispatch_url';

  IF v_url IS NULL OR v_url = '' THEN
    RETURN;
  END IF;

  -- Secreto compartido para el header que valida el despachador.
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'dispatch_secret';

  -- Empujón asincrónico. Body mínimo SIN PHI; el despachador hace su propio
  -- claim de la cola (no confía en el body).
  PERFORM net.http_post(
    url     => v_url,
    body    => '{}'::jsonb,
    headers => jsonb_build_object(
                 'Content-Type',     'application/json',
                 'x-dispatch-secret', coalesce(v_secret, '')
               )
  );
EXCEPTION WHEN OTHERS THEN
  -- BEST-EFFORT: el push es el camino rápido, no la fuente de verdad. Cualquier
  -- excepción (Vault, pg_net, red) se traga para que el encolado del turno NO
  -- se rompa. El cron de respaldo levantará la fila pending.
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.push_dispatch_notifications() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.push_dispatch_notifications() IS
  'F09.5c: empujón best-effort al despachador (net.http_post asincrónico). Lee '
  'URL+secreto de vault (dispatch_url / dispatch_secret). Traga toda excepción: '
  'un push fallido NUNCA rompe el encolado; el cron de F09.5e es el backstop. '
  'SECURITY DEFINER; solo lo invocan las funciones de encolado.';

-- ---------------------------------------------------------------------
-- 2) Re-definición de las funciones de encolado de F09.1: MISMA lógica de
--    encolado + el empujón al final. El CREATE OR REPLACE preserva owner y ACL
--    (REVOKE de F09.1 sigue vigente); re-aplicamos el REVOKE por claridad.
-- ---------------------------------------------------------------------

-- 2.1 Encolar (CONFIRMATION / CANCELLATION): INSERT idempotente + empujón.
CREATE OR REPLACE FUNCTION public.enqueue_appointment_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.appointment_notifications (appointment_id, clinic_id, type)
  VALUES (NEW.id, NEW.clinic_id, TG_ARGV[0])
  ON CONFLICT (appointment_id, type) DO NOTHING;

  -- F09.5c: empujón inmediato (best-effort) tras encolar.
  PERFORM public.push_dispatch_notifications();

  RETURN NEW;
END;
$$;

-- 2.2 Reenvío de confirmación (reprogramación): UPSERT que RESETEA a 'pending'
--     + empujón para re-despacho inmediato con el nuevo horario/.ics.
CREATE OR REPLACE FUNCTION public.reset_confirmation_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.appointment_notifications (appointment_id, clinic_id, type)
  VALUES (NEW.id, NEW.clinic_id, 'CONFIRMATION')
  ON CONFLICT (appointment_id, type) DO UPDATE
    SET status = 'pending',
        resend_message_id = NULL,
        sent_at = NULL,
        error = NULL;

  -- F09.5c: empujón inmediato (best-effort) tras reabrir la confirmación.
  PERFORM public.push_dispatch_notifications();

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_appointment_notification() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_confirmation_notification() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.enqueue_appointment_notification() IS
  'F09.1+F09.5c: encola (tipo vía TG_ARGV[0], ON CONFLICT DO NOTHING) y dispara '
  'el empujón pg_net best-effort. SECURITY DEFINER. Solo por trigger.';
COMMENT ON FUNCTION public.reset_confirmation_notification() IS
  'F09.1+F09.5c: reabre la CONFIRMATION (UPSERT a pending) en reprogramación y '
  'dispara el empujón pg_net best-effort. SECURITY DEFINER. Solo por trigger.';

COMMIT;
