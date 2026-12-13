-- =====================================================================
-- F09.5b — Claim atómico de la cola de notificaciones (anti-doble-envío)
-- =====================================================================
-- Cierra el agujero de CONCURRENCIA del despachador (feature doc F09 §4 / §5).
--
-- PROBLEMA: a partir de F09.5c/e habrá DOS invocadores concurrentes del
--   despachador `dispatch-notifications` —el empujón pg_net del trigger y el
--   cron de respaldo—. Con el `SELECT ... WHERE status='pending'` de F09.5a,
--   ambos pueden leer la MISMA fila `pending` y mandar el mail DOS VECES.
--
-- POR QUÉ NO ALCANZA `FOR UPDATE` A SECAS: el lock de Postgres vive dentro de
--   la transacción. El envío real (HTTP a Resend) ocurre en el código JS del
--   isolate, FUERA de esa transacción. Para cuando se manda el mail, el lock ya
--   se soltó. Hay que RESERVAR la fila (pasarla a un estado intermedio
--   `sending`) ATÓMICAMENTE, en una sola sentencia, ANTES de enviar.
--
-- SOLUCIÓN (3 piezas, todas en esta migración):
--   1) `sending` se suma al CHECK de status + columna `claimed_at` (marca de
--      reserva, permite detectar zombies).
--   2) RPC `claim_pending_notifications(batch)` — reserva atómica de filas
--      pending → sending con FOR UPDATE SKIP LOCKED. Dos llamadas concurrentes
--      NUNCA devuelven la misma fila.
--   3) RPC `requeue_stale_sending(interval)` — rescate de "zombies": filas que
--      quedaron en `sending` porque el despachador se cayó entre el claim y el
--      envío. La CABLEA el cron en F09.5e (acá NO se crea el cron); se deja
--      lista la función.
--
-- SEGURIDAD: ambas RPC son SECURITY DEFINER (owner postgres) con
--   `SET search_path = ''`, mismo posture que las funciones de encolado de
--   F09.1 (enqueue_appointment_notification / reset_confirmation_notification).
--   A diferencia de aquéllas (trigger functions, sin GRANT a nadie), estas las
--   invoca el DESPACHADOR con el service_role key: REVOKE de PUBLIC/anon/
--   authenticated + GRANT EXECUTE solo a service_role. Ningún cliente del
--   browser puede reservar ni reencolar la cola.
--
-- COMPLIANCE (Ley 26.529): la cola sigue SIN PHI; estas funciones solo mueven
--   ids/status/timestamps. `RETURNS SETOF appointment_notifications` no expone
--   datos del paciente (la tabla no los guarda).
--
-- EXPAND-ONLY / idempotente: DROP+ADD del CHECK con el mismo nombre, ADD COLUMN
--   IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION.
--   No dropea datos ni columnas. Transaccional (BEGIN/COMMIT).
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- PIEZA 1 — estado intermedio `sending` + columna `claimed_at`
-- ---------------------------------------------------------------------
-- El CHECK de F09.1 (constraint `appointment_notifications_status_check`,
-- definido inline en CREATE TABLE) NO contemplaba `sending`. En Postgres un
-- CHECK no se "altera": se dropea y se recrea con el set ampliado. Mantenemos
-- el MISMO nombre de constraint para no dejar drift respecto de F09.1.
ALTER TABLE public.appointment_notifications
  DROP CONSTRAINT IF EXISTS appointment_notifications_status_check;

ALTER TABLE public.appointment_notifications
  ADD CONSTRAINT appointment_notifications_status_check
  CHECK (status IN (
    'pending',     -- encolada, sin reservar
    'sending',     -- RESERVADA por un claim, envío en curso (F09.5b)
    'sent',        -- enviada OK a Resend
    'failed',      -- falló el despacho
    'delivered',   -- confirmada por resend-webhook (F09.5d)
    'bounced',     -- rebote (resend-webhook)
    'complained'   -- spam complaint (resend-webhook)
  ));

-- `claimed_at`: cuándo se reservó la fila (status→sending). NULL mientras está
-- pending / tras un reencolado. Permite al cron (F09.5e) detectar zombies:
-- filas `sending` con claimed_at antiguo = despachador que murió antes de enviar.
ALTER TABLE public.appointment_notifications
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

COMMENT ON COLUMN public.appointment_notifications.claimed_at IS
  'F09.5b: timestamp de reserva (status→sending) por claim_pending_notifications. '
  'NULL en pending. requeue_stale_sending() lo usa para rescatar zombies.';

-- Índice parcial para el hot-path del claim: filtra `pending` y ordena por
-- created_at (FIFO) sin tocar las filas ya despachadas. El idx_..._status de
-- F09.1 ya cubre el barrido de `sending` del requeue (volumen chico).
CREATE INDEX IF NOT EXISTS idx_appointment_notifications_pending
  ON public.appointment_notifications (created_at)
  WHERE status = 'pending';

-- ---------------------------------------------------------------------
-- PIEZA 2 — claim atómico: reserva pending → sending
-- ---------------------------------------------------------------------
-- El UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) es la pieza
-- clave de la atomicidad: en UNA sentencia, la subconsulta toma un lock de fila
-- sobre las pending elegidas y SALTEA (SKIP LOCKED) las que otro claim
-- concurrente ya tiene tomadas. Resultado: dos invocadores nunca reservan la
-- misma fila; el segundo se lleva el siguiente lote disjunto (o vacío).
--
-- SECURITY DEFINER no es lo que da la atomicidad (eso lo da la sentencia); está
-- por consistencia de posture con F09.1 y para que el despachador entre por un
-- canal único y auditado. RETURNS SETOF: devuelve las filas ya reservadas para
-- que el despachador arme el payload y envíe.
CREATE OR REPLACE FUNCTION public.claim_pending_notifications(p_batch_size integer)
RETURNS SETOF public.appointment_notifications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.appointment_notifications
     SET status = 'sending',
         claimed_at = now()
   WHERE id IN (
     SELECT id
       FROM public.appointment_notifications
      WHERE status = 'pending'
      ORDER BY created_at
      LIMIT p_batch_size
      FOR UPDATE SKIP LOCKED
   )
  RETURNING *;
END;
$$;

-- Solo el despachador (service_role) puede reservar. Ningún cliente browser.
REVOKE ALL ON FUNCTION public.claim_pending_notifications(integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.claim_pending_notifications(integer) TO service_role;

COMMENT ON FUNCTION public.claim_pending_notifications(integer) IS
  'F09.5b: reserva atómica de hasta p_batch_size filas pending → sending '
  '(FOR UPDATE SKIP LOCKED) y las devuelve. Anti-doble-envío bajo invocadores '
  'concurrentes (pg_net + cron). SECURITY DEFINER; solo service_role (el '
  'despachador dispatch-notifications) la invoca.';

-- ---------------------------------------------------------------------
-- PIEZA 2b — rescate de zombies (LISTA, sin cablear al cron)
-- ---------------------------------------------------------------------
-- Si el despachador reserva una fila (→sending) y muere ANTES de enviar, la
-- fila queda colgada en `sending` para siempre: ningún claim futuro la ve
-- (claim solo toma `pending`). Esta función la devuelve a `pending` para
-- reintentar. La invocará el CRON en F09.5e con un intervalo prudente (sugerido
-- 15 min — holgado sobre el tiempo máximo de un despacho normal, evita
-- reencolar una fila que todavía se está enviando de verdad). Devuelve cuántas
-- filas rescató. ACÁ NO SE CREA EL CRON.
CREATE OR REPLACE FUNCTION public.requeue_stale_sending(p_older_than interval)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.appointment_notifications
     SET status = 'pending',
         claimed_at = NULL
   WHERE status = 'sending'
     AND claimed_at < now() - p_older_than;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_stale_sending(interval) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.requeue_stale_sending(interval) TO service_role;

COMMENT ON FUNCTION public.requeue_stale_sending(interval) IS
  'F09.5b: rescata zombies — filas sending con claimed_at < now()-p_older_than '
  '(despachador caído entre claim y envío) vuelven a pending. Devuelve el conteo. '
  'SECURITY DEFINER; solo service_role. El cron de F09.5e la llama (~15 min); '
  'acá NO se crea el cron.';

COMMIT;
