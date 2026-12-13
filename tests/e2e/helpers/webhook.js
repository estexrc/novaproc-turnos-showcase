import { Webhook } from 'svix';

/**
 * Firma un payload simulando una llamada de Resend con la librería oficial Svix.
 * Usar el mismo RESEND_WEBHOOK_SECRET que está configurado en Supabase.
 *
 * Devuelve los headers que hay que mandar en el POST al webhook.
 */
export function signWebhookPayload(payload, secret = process.env.TEST_RESEND_WEBHOOK_SECRET) {
  if (!secret) {
    throw new Error('TEST_RESEND_WEBHOOK_SECRET no está configurado en .env.test');
  }

  const wh = new Webhook(secret);
  const svixId = `msg_test_${Date.now()}_${Math.random().toString(36).substring(7)}`;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify(payload);

  const signature = wh.sign(svixId, new Date(parseInt(timestamp) * 1000), body);

  return {
    svixId,
    headers: {
      'svix-id': svixId,
      'svix-timestamp': timestamp,
      'svix-signature': signature,
      'content-type': 'application/json',
    },
    body,
  };
}

/**
 * Construye un payload válido de Resend para el tipo de evento dado.
 */
export function buildResendEventPayload({ eventType, profileId, email = 'delivered@resend.dev' }) {
  return {
    created_at: new Date().toISOString(),
    type: eventType,
    data: {
      created_at: new Date().toISOString(),
      email_id: `test_${Math.random().toString(36).substring(7)}`,
      from: 'no-reply@mail.novaproc.com',
      subject: 'Test event',
      to: [email],
      tags: {
        flow: 'invite-patient',
        ...(profileId && { profile_id: profileId }),
      },
    },
  };
}
