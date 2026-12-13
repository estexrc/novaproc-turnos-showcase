import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { Webhook } from "npm:svix@1.42.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders, handleCorsPreflightRequest } from '../_shared/cors.ts';
import { maskEmail } from '../_shared/utils.ts';
import { initSentry, wrapHandler, captureBusinessEvent } from '../_shared/sentry.ts';

initSentry("resend-webhook");

// Maps actionable Resend event types to invitation_status values.
// email.sent and email.delivery_delayed are intentionally omitted:
// - 'sent' is already set by invite-patient on dispatch
// - 'delivery_delayed' is transient and non-terminal
const STATUS_MAP: Record<string, string> = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
};

// ── F09.5d — Flows de turnos (appointment_notifications) ──────────────────────
// Estos flows los emite el despachador (dispatch-notifications, F09.5a/b) con los
// tags flow=appointment-<tipo> + notification_id=<id de la fila>, y guarda el
// resend_message_id en la fila al pasar a 'sent'. resend-webhook mueve acá el
// status de esa fila ante los eventos de entrega de Resend.
const APPOINTMENT_FLOWS = new Set<string>([
  'appointment-confirmation',
  'appointment-cancellation',
  'appointment-reminder',
]);

// Eventos accionables → appointment_notifications.status. Mapa PROPIO, separado de
// STATUS_MAP: suma email.failed→failed para los turnos SIN alterar el flow
// invite-patient (que lee STATUS_MAP y sigue ignorando email.failed igual que antes).
const APPOINTMENT_STATUS_MAP: Record<string, string> = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.failed': 'failed',
};

// Anti-downgrade: para cada status DESTINO, los status ORIGEN desde los que es una
// transición válida. La guarda se aplica ATÓMICA en el WHERE del UPDATE (evita
// TOCTOU entre eventos delivered/bounced casi simultáneos). Replica el molde de
// is_invitation_status_upgrade adaptado a appointment_notifications:
//   - agrega el estado intermedio 'sending' (F09.5b);
//   - delivered/bounced/complained: 'delivered' puede ESCALAR a bounced/complained
//     (un rebote/spam posterior a la entrega es real y más severo);
//   - 'failed' SOLO desde pending/sending/sent — NO desde delivered: un email.failed
//     tardío/fuera de orden no debe pisar una entrega ya confirmada (regla F09.5d);
//   - un terminal (bounced/complained/failed) no se pisa con nada (no figura como origen).
const ALLOWED_PRIOR: Record<string, string[]> = {
  delivered: ['pending', 'sending', 'sent'],
  bounced: ['pending', 'sending', 'sent', 'delivered'],
  complained: ['pending', 'sending', 'sent', 'delivered'],
  failed: ['pending', 'sending', 'sent'],
};

serve(wrapHandler("resend-webhook", async (req) => {
  const cors = getCorsHeaders(req);
  const corsResponse = handleCorsPreflightRequest(req);
  if (corsResponse) return corsResponse;

  // Read raw body BEFORE any parsing — Svix recomputes HMAC over the exact bytes
  const rawBody = await req.text();

  const webhookSecret = Deno.env.get('RESEND_WEBHOOK_SECRET');
  if (!webhookSecret) {
    console.error('[resend-webhook] RESEND_WEBHOOK_SECRET not configured');
    return new Response('Server misconfigured', { status: 500, headers: cors });
  }

  // Verify Svix HMAC signature — throws on invalid signature or replayed timestamp
  const wh = new Webhook(webhookSecret);
  let event: Record<string, unknown>;
  try {
    event = wh.verify(rawBody, {
      'svix-id': req.headers.get('svix-id') ?? '',
      'svix-timestamp': req.headers.get('svix-timestamp') ?? '',
      'svix-signature': req.headers.get('svix-signature') ?? '',
    }) as Record<string, unknown>;
  } catch (err) {
    console.error('[resend-webhook] Signature verification failed:', err);
    // F07.4 P5 — firma HMAC inválida (posible payload forjado o secret rotado).
    // Solo el svix-id (ID de evento) y el tamaño del body; nunca el contenido.
    captureBusinessEvent('Resend webhook signature invalid', 'error', {
      headerSvixId: req.headers.get('svix-id'),
      payloadSize: rawBody?.length,
    });
    return new Response('Invalid signature', { status: 401, headers: cors });
  }

  const supabaseAdmin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  // Extract fields from the verified event
  const eventType = event.type as string;
  const data = event.data as Record<string, unknown>;
  const tags = data.tags as Record<string, string> | undefined;
  const recipientEmail = (data.to as string[] | undefined)?.[0] ?? '';

  // svix-id is the stable retry ID — same event retried arrives with the same svix-id
  const svixId = req.headers.get('svix-id') ?? '';

  const flow = tags?.flow ?? null;
  const profileId = tags?.profile_id ?? null;
  const notificationId = tags?.notification_id ?? null; // F09.5d: tag del despachador de turnos

  console.log('[resend-webhook] Event received:', {
    event_id: svixId,
    event_type: eventType,
    flow,
    profile_id: profileId,
    email: maskEmail(recipientEmail),
  });

  // Idempotency: attempt INSERT — conflict on UNIQUE(event_id) means duplicate delivery
  const { error: insertError } = await supabaseAdmin
    .from('resend_webhook_events')
    .insert({
      event_id: svixId,
      event_type: eventType,
      email: recipientEmail,
      flow,
      profile_id: profileId,
      raw_payload: event,
    });

  if (insertError) {
    if (insertError.code === '23505') {
      console.log('[resend-webhook] Duplicate event, skipping:', svixId);
      return new Response(JSON.stringify({ ok: true, duplicate: true }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
    console.error('[resend-webhook] Failed to insert audit row:', insertError);
    return new Response('DB error', { status: 500, headers: cors });
  }

  // Branch by flow — audit row is always saved regardless of branch
  if (flow === 'recovery') {
    console.log('[resend-webhook] Recovery event ignored:', { event_id: svixId, event_type: eventType, email: maskEmail(recipientEmail) });
    return new Response(JSON.stringify({ ok: true, flow: 'recovery' }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  // ── F09.5d — Flows de turnos: actualizan appointment_notifications.status ──────
  // Clave de mapeo: resend_message_id (= data.email_id del evento), que el
  // despachador guardó en la fila al enviar. Ata el evento al ENVÍO puntual; es más
  // robusto que el tag notification_id porque la reprogramación REUSA el id de la
  // fila (ON CONFLICT DO UPDATE resetea CONFIRMATION + NULLea resend_message_id),
  // así que un evento viejo mapeado por notification_id pisaría un envío nuevo. El
  // tag notification_id se usa solo como cross-check/refuerzo, no como clave de write.
  if (flow && APPOINTMENT_FLOWS.has(flow)) {
    const newStatus = APPOINTMENT_STATUS_MAP[eventType];
    if (!newStatus) {
      // email.sent / email.delivery_delayed / email.opened / etc. → no accionable.
      console.log('[resend-webhook] Appointment event not actionable, skipping:', { event_id: svixId, event_type: eventType, flow });
      return new Response(JSON.stringify({ ok: true, not_actionable: true }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    const emailId = (data.email_id as string | undefined) ?? null;
    if (!emailId) {
      console.warn('[resend-webhook] Appointment event missing data.email_id, cannot map to row:', { event_id: svixId, flow });
      return new Response(JSON.stringify({ ok: true, missing_email_id: true }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    // Lectura por la clave canónica — solo para observabilidad (status previo) y
    // cross-check del tag. La guarda real va atómica en el WHERE del UPDATE.
    const { data: notifRow } = await supabaseAdmin
      .from('appointment_notifications')
      .select('id, status')
      .eq('resend_message_id', emailId)
      .maybeSingle();

    if (!notifRow) {
      // Sin fila para este message_id: envío inexistente (p. ej. fila reseteada por
      // reprogramación → nuevo message_id) o evento ajeno. Auditado igual; sin update.
      console.warn('[resend-webhook] No appointment_notification row for message_id, skipping:', { event_id: svixId, flow });
      return new Response(JSON.stringify({ ok: true, row_not_found: true }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    // Refuerzo: si el tag notification_id viene y no coincide con la fila hallada por
    // message_id, es una anomalía de mapeo. Confiamos en message_id y lo registramos.
    if (notificationId && notificationId !== notifRow.id) {
      console.warn('[resend-webhook] notification_id tag mismatch vs message_id row:', {
        event_id: svixId, tag_notification_id: notificationId, row_id: notifRow.id,
      });
    }

    // Guarda anti-downgrade ATÓMICA: el UPDATE solo aplica si el status actual está
    // entre los orígenes válidos para newStatus (ALLOWED_PRIOR). En una sola sentencia.
    const allowedPrior = ALLOWED_PRIOR[newStatus];
    const { data: updatedRows, error: updateError } = await supabaseAdmin
      .from('appointment_notifications')
      .update({ status: newStatus })
      .eq('resend_message_id', emailId)
      .in('status', allowedPrior)
      .select('id');

    if (updateError) {
      console.error('[resend-webhook] Failed to update appointment_notification status:', updateError);
      return new Response('DB error', { status: 500, headers: cors });
    }

    const applied = (updatedRows?.length ?? 0) > 0;
    console.log('[resend-webhook] Appointment notification status transition:', {
      event_id: svixId,
      flow,
      previous: notifRow.status,
      attempted: newStatus,
      action: applied ? 'updated' : 'no_upgrade',
    });

    return new Response(JSON.stringify(applied ? { ok: true, updated: true } : { ok: true, no_upgrade: true }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  if (flow !== 'invite-patient') {
    console.warn('[resend-webhook] Unknown or missing flow, audit saved:', { event_id: svixId, flow });
    return new Response(JSON.stringify({ ok: true, unknown_flow: true }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  // invite-patient flow: profile_id tag is required to update profiles
  if (!profileId) {
    console.warn('[resend-webhook] invite-patient event missing profile_id tag:', { event_id: svixId });
    return new Response(JSON.stringify({ ok: true, missing_profile_id: true }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  // Only act on terminal/meaningful delivery events
  const newStatus = STATUS_MAP[eventType];
  if (!newStatus) {
    console.log('[resend-webhook] Event type not actionable, skipping status update:', { event_id: svixId, event_type: eventType });
    return new Response(JSON.stringify({ ok: true, not_actionable: true }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  // Read current status to guard against downgrades
  const { data: profileRow } = await supabaseAdmin
    .from('patients')
    .select('invitation_status')
    .eq('id', profileId)
    .maybeSingle();

  if (!profileRow) {
    console.warn('[resend-webhook] Profile not found, skipping status update:', { event_id: svixId, profile_id: profileId });
    return new Response(JSON.stringify({ ok: true, profile_not_found: true }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  // is_invitation_status_upgrade guards terminal states and backward transitions
  const { data: shouldUpgrade } = await supabaseAdmin
    .rpc('is_invitation_status_upgrade', {
      current_status: profileRow.invitation_status,
      new_status: newStatus,
    });

  if (!shouldUpgrade) {
    console.log('[resend-webhook] Status transition skipped:', {
      event_id: svixId,
      profile_id: profileId,
      current: profileRow.invitation_status,
      attempted: newStatus,
      action: 'no_upgrade',
    });
    return new Response(JSON.stringify({ ok: true, no_upgrade: true }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  const { error: updateError } = await supabaseAdmin
    .from('patients')
    .update({ invitation_status: newStatus })
    .eq('id', profileId);

  if (updateError) {
    console.error('[resend-webhook] Failed to update profile status:', updateError);
    return new Response('DB error', { status: 500, headers: cors });
  }

  console.log('[resend-webhook] Status updated:', {
    event_id: svixId,
    profile_id: profileId,
    previous: profileRow.invitation_status,
    new: newStatus,
    action: 'updated',
  });

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}));
