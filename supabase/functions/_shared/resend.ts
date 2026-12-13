import type { SendEmailParams, SendEmailResult } from './types.ts';
import { captureBusinessEvent } from './sentry.ts';

const RESEND_API_URL = 'https://api.resend.com/emails';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const fromEmail = Deno.env.get('RESEND_FROM_EMAIL');

  if (!apiKey || !fromEmail) {
    console.error('[resend] Missing config: RESEND_API_KEY or RESEND_FROM_EMAIL not set');
    return {
      success: false,
      code: 'MISSING_CONFIG',
      error: 'Email service not configured',
    };
  }

  if (!EMAIL_REGEX.test(params.to)) {
    console.error('[resend] Invalid email format');
    return {
      success: false,
      code: 'INVALID_EMAIL',
      error: 'Invalid email format',
    };
  }

  if (params.tags && params.tags.length > 0) {
    const TAG_REGEX = /^[a-zA-Z0-9_-]+$/;
    for (const tag of params.tags) {
      if (!TAG_REGEX.test(tag.name) || tag.name.length > 256) {
        throw new Error(`Invalid tag name: "${tag.name}". Must match /^[a-zA-Z0-9_-]+$/ and be <= 256 chars.`);
      }
      if (!TAG_REGEX.test(tag.value) || tag.value.length > 256) {
        throw new Error(`Invalid tag value: "${tag.value}". Must match /^[a-zA-Z0-9_-]+$/ and be <= 256 chars.`);
      }
    }
  }

  const payload: Record<string, unknown> = {
    from: fromEmail,
    to: [params.to],
    subject: params.subject,
    html: params.html,
  };
  if (params.text) payload.text = params.text;
  if (params.replyTo) payload.reply_to = params.replyTo;
  if (params.tags && params.tags.length > 0) payload.tags = params.tags;
  // Adjuntos: solo se agrega la clave si hay al menos uno. Si está
  // ausente/vacío, el payload queda idéntico al de antes (retrocompat).
  // `content` ya viene en base64 (formato REST de Resend). NO se loguea:
  // puede ser grande y, en el .ics, contiene PHI (nombre del paciente).
  if (params.attachments && params.attachments.length > 0) {
    payload.attachments = params.attachments;
  }

  let response: Response;
  try {
    response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('[resend] Network error:', err instanceof Error ? err.message : 'unknown');
    return {
      success: false,
      code: 'NETWORK_ERROR',
      error: 'Failed to reach email service',
    };
  }

  if (!response.ok) {
    let errorBody = '';
    try {
      errorBody = await response.text();
    } catch {
      errorBody = '(no body)';
    }
    // PHI: el body crudo de Resend puede incluir el email del destinatario en
    // errores de validación (Ley 25.326). NO se vuelca; solo status + longitud.
    console.error('[resend] API error:', response.status, `(body omitido — ${errorBody.length} chars)`);
    // F07.4 P4 — Resend respondió non-2xx. Señal de error con status + flow/profile
    // derivados de los tags. Los tags son un array {name,value} (no un objeto),
    // así que extraemos flow/profile_id por nombre. Sin email ni datos del paciente.
    const flow = params.tags?.find((t) => t.name === 'flow')?.value;
    const profileId = params.tags?.find((t) => t.name === 'profile_id')?.value;
    captureBusinessEvent('Resend sendEmail non-2xx response', 'error', {
      httpStatus: response.status,
      flow,
      profileId,
    });
    return {
      success: false,
      code: 'RESEND_API_ERROR',
      error: `Email service returned ${response.status}`,
    };
  }

  let data: { id?: string };
  try {
    data = await response.json();
  } catch {
    console.error('[resend] Invalid JSON response');
    return {
      success: false,
      code: 'UNKNOWN_ERROR',
      error: 'Invalid response from email service',
    };
  }

  if (!data.id) {
    console.error('[resend] Missing message ID in response');
    return {
      success: false,
      code: 'UNKNOWN_ERROR',
      error: 'Email service did not return message ID',
    };
  }

  console.log('[resend] Email sent successfully, messageId:', data.id);
  return { success: true, messageId: data.id };
}
