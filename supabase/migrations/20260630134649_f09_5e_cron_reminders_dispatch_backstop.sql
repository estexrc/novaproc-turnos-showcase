-- =====================================================================
-- F09.5e — El CRON: barrido 24h, despacho de respaldo, rescate de zombies,
--          housekeeping de pg_net (feature doc F09 §4.5 / §7)
-- =====================================================================
-- Última tarjeta del núcleo de notificaciones. Enciende el reloj que sostiene
-- todo el pipeline outbox cuando el camino rápido (empujón pg_net de F09.5c) no
-- alcanza. Cuatro responsabilidades, en 1 RPC nueva + 3 jobs pg_cron:
--
--   1) BARRIDO 24h  → encola REMINDER_24H de los turnos que ocurren dentro de
--      las próximas 24h. Es lógica NUEVA (los triggers de F09.1 solo encolan
--      CONFIRMATION/CANCELLATION; el recordatorio no tiene trigger). Va como RPC
--      SECURITY DEFINER `sweep_appointment_reminders()` (testeable, misma postura
--      que F09.1/5b) — no inline en el job.
--   2) DESPACHO DE RESPALDO → backstop del empujón pg_net de F09.5c. Reusa
--      `public.push_dispatch_notifications()` (lee URL+secreto de Vault, hace el
--      net.http_post best-effort). Si un empujón inmediato falló (Vault sin
--      cargar, pg_net caído, red), la fila quedó `pending` y este job la levanta.
--   3) RESCATE DE ZOMBIES → cablea `requeue_stale_sending('15 minutes')` (RPC
--      lista desde F09.5b): filas que quedaron en `sending` porque el despachador
--      murió entre el claim y el envío vuelven a `pending`.
--   4) HOUSEKEEPING pg_net → purga `net._http_response` viejo (hallazgo de F09.5c:
--      pg_net 0.20.0 acumula las respuestas y NO trae función de expiración —
--      no existe net.delete_expired_responses() en esta versión; se limpia con un
--      DELETE por antigüedad sobre la columna `created`).
--
-- DECISIÓN BARRIDO — ¿ventana [now+23h, now+24h] o catch-all <= now+24h?
--   Se eligió CATCH-ALL: encolar TODO turno activo/futuro con
--   (appointment_date+start_time) en (now, now+24h] que aún no tenga REMINDER_24H.
--   Por qué, y no la ventana estrecha:
--     · ROBUSTEZ: con la ventana, un turno se ESCAPA sin recordatorio si el cron
--       pierde una corrida (downtime) o si el turno se reserva con < 23h de
--       anticipación (nunca cae dentro de [23h,24h]). El catch-all lo agarra en
--       cuanto entra en la ventana de 24h.
--     · SIN DUPLICADOS: el UNIQUE(appointment_id, type) + ON CONFLICT DO NOTHING
--       garantiza una sola fila REMINDER_24H por turno aunque el job pase muchas
--       veces dentro de las 24h.
--     · El "costo" del catch-all (una reserva de < 24h recibe el recordatorio poco
--       después de la confirmación) también lo tiene la ventana para reservas de
--       ~24h, así que no es un diferencial; la robustez sí.
--
-- ESTADOS QUE CALIFICAN: solo turnos que TODAVÍA van a ocurrir →
--   status IN ('PENDIENTE','CONFIRMADO'). Excluidos CANCELADO/COMPLETADO/ATENDIDO/
--   ASISTIÓ/FALTÓ/BLOCKED (ya pasaron, se cancelaron, o no son turnos reales).
--   Además patient_id IS NOT NULL (no se recuerda un bloqueo de agenda) y
--   clinic_id IS NOT NULL (columna nullable en appointments, pero NOT NULL en la
--   cola: una fila sin clínica no puede encolarse — se excluye en vez de abortar
--   el barrido entero).
--
-- TZ (regla del repo / molde FDE_05): nunca CURRENT_DATE. La comparación va contra
--   (now() AT TIME ZONE 'America/Argentina/Buenos_Aires'), que da el wall-clock
--   local; (appointment_date + start_time) es timestamp sin tz en ese mismo marco.
--
-- VAULT (settings que DEBEN existir — ya documentados en F09.5c, el cron los reusa):
--   El job de despacho-respaldo invoca push_dispatch_notifications(), que lee de
--   `vault.decrypted_secrets` por nombre. Cargar (LOCAL via alias docker `kong`):
--     select vault.create_secret('http://kong:8000/functions/v1/dispatch-notifications','dispatch_url','...');
--     select vault.create_secret('<DISPATCH_SECRET de test>','dispatch_secret','...');
--   PROD: dispatch_url = https://<project-ref>.supabase.co/functions/v1/dispatch-notifications
--   Si no están cargados, el push se saltea en silencio (best-effort) — los jobs
--   no fallan; solo no sale el mail hasta que se carguen los secretos.
--
-- SEGURIDAD: sweep_appointment_reminders() es SECURITY DEFINER (owner postgres)
--   con SET search_path = '' — misma postura que enqueue_* / claim_* (F09.1/5b).
--   No toma input del usuario; deriva todo de la tabla. REVOKE de PUBLIC/anon/
--   authenticated + GRANT EXECUTE a service_role. Los jobs corren como `postgres`
--   (rol que agenda en la migración), que es owner y ejecuta sin restricción.
--
-- IDEMPOTENTE: CREATE OR REPLACE de la RPC; cada job con guard unschedule→schedule
--   (molde FDE_05). Re-correr la migración (db reset) deja exactamente 1 fila por
--   job en cron.job. Transaccional (BEGIN/COMMIT).
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) RPC del BARRIDO 24h — encola REMINDER_24H (catch-all, idempotente)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sweep_appointment_reminders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  INSERT INTO public.appointment_notifications (appointment_id, clinic_id, type)
  SELECT a.id, a.clinic_id, 'REMINDER_24H'
  FROM public.appointments a
  WHERE a.status IN ('PENDIENTE', 'CONFIRMADO')        -- solo turnos que aún van a ocurrir
    AND a.patient_id IS NOT NULL                       -- no se recuerda un bloqueo de agenda
    AND a.clinic_id  IS NOT NULL                       -- clinic_id es NOT NULL en la cola
    -- Ventana catch-all: futuro inmediato hasta 24h (TZ AR, molde FDE_05).
    AND (a.appointment_date + a.start_time) >  (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')
    AND (a.appointment_date + a.start_time) <= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires') + interval '24 hours'
  ON CONFLICT (appointment_id, type) DO NOTHING;        -- UNIQUE(appointment_id,type): 1 sola fila

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.sweep_appointment_reminders() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.sweep_appointment_reminders() TO service_role;

COMMENT ON FUNCTION public.sweep_appointment_reminders() IS
  'F09.5e: barrido 24h. Encola REMINDER_24H (ON CONFLICT DO NOTHING) de los turnos '
  'PENDIENTE/CONFIRMADO con paciente y clínica cuyo (appointment_date+start_time) cae '
  'en (now, now+24h] en TZ AR. Catch-all idempotente (UNIQUE evita duplicados). '
  'Devuelve cuántas filas encoló. SECURITY DEFINER; la invoca el cron (postgres) y '
  'service_role para test.';

-- ---------------------------------------------------------------------
-- 2) Jobs pg_cron (guard idempotente unschedule→schedule, molde FDE_05)
-- ---------------------------------------------------------------------
-- pg_cron ya está instalado (FDE_05). pg_net ya está instalado (F09.1 reenable).
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $migration$
BEGIN
  -- 2.1 BARRIDO + DESPACHO DE RESPALDO — cada 10 min.
  --     Encola los recordatorios que falten y empuja al despachador (backstop del
  --     empujón inmediato de F09.5c). push_dispatch_notifications es best-effort:
  --     si Vault no está cargado o pg_net falla, no rompe el job (las filas quedan
  --     pending para la próxima corrida).
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notif-recordatorios-despacho') THEN
    PERFORM cron.unschedule('notif-recordatorios-despacho');
  END IF;
  PERFORM cron.schedule(
    'notif-recordatorios-despacho',
    '*/10 * * * *',
    $cmd$
      SELECT public.sweep_appointment_reminders();
      SELECT public.push_dispatch_notifications();
    $cmd$
  );

  -- 2.2 RESCATE DE ZOMBIES — cada 15 min. Filas 'sending' con claimed_at >15min
  --     (despachador caído entre claim y envío) vuelven a 'pending'. Umbral 15min:
  --     holgado sobre el tiempo de un despacho normal, no reencola un envío en curso.
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notif-rescate-zombies') THEN
    PERFORM cron.unschedule('notif-rescate-zombies');
  END IF;
  PERFORM cron.schedule(
    'notif-rescate-zombies',
    '*/15 * * * *',
    $cmd$ SELECT public.requeue_stale_sending(interval '15 minutes'); $cmd$
  );

  -- 2.3 HOUSEKEEPING pg_net — 1×/día (04:00 UTC ≈ 01:00 AR, baja carga). pg_net
  --     0.20.0 no expira solo; purgamos las respuestas > 6h (la columna `created`).
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notif-limpieza-pgnet') THEN
    PERFORM cron.unschedule('notif-limpieza-pgnet');
  END IF;
  PERFORM cron.schedule(
    'notif-limpieza-pgnet',
    '0 4 * * *',
    $cmd$ DELETE FROM net._http_response WHERE created < now() - interval '6 hours'; $cmd$
  );
END
$migration$;

COMMIT;
