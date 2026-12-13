// Helper de confirmación de email por Mailpit (buzón local del stack Supabase).
// SOLO LOCAL: opera contra 127.0.0.1/localhost (Mailpit en :54324 + verify en :54321).
// NUNCA usa service-role — confirma siguiendo el link real del mail, como un usuario.

const MAILPIT_URL = 'http://127.0.0.1:54324';

function assertLocal(url) {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url)) {
    throw new Error(`[mailpit] URL no local, abortado por seguridad: ${url}`);
  }
}

/**
 * Confirma la cuenta de `address` siguiendo el link del mail de confirmación.
 * Hace polling al buzón de Mailpit (el mail puede tardar en llegar).
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} address  email destinatario (único por corrida)
 * @param {{ timeoutMs?: number }} opts
 */
export async function confirmEmail(page, address, { timeoutMs = 15000 } = {}) {
  assertLocal(MAILPIT_URL);

  const target = address.toLowerCase();
  const deadline = Date.now() + timeoutMs;
  let messageId = null;

  // 1. Encontrar el mensaje MÁS RECIENTE para esta dirección con subject de confirmación.
  while (Date.now() < deadline) {
    const res = await page.request.get(`${MAILPIT_URL}/api/v1/messages?limit=50`);
    if (res.ok()) {
      const data = await res.json();
      // Mailpit devuelve los mensajes ordenados del más nuevo al más viejo.
      const match = (data.messages || []).find(
        (m) =>
          (m.To || []).some((t) => t.Address?.toLowerCase() === target) &&
          /confirm/i.test(m.Subject || '')
      );
      if (match) {
        messageId = match.ID;
        break;
      }
    }
    await page.waitForTimeout(500);
  }

  if (!messageId) {
    throw new Error(
      `[mailpit] No llegó mail de confirmación para ${address} en ${timeoutMs}ms.`
    );
  }

  // 2. Traer el cuerpo del mensaje y extraer el link de verificación.
  const msgRes = await page.request.get(`${MAILPIT_URL}/api/v1/message/${messageId}`);
  if (!msgRes.ok()) {
    throw new Error(`[mailpit] No se pudo traer el mensaje ${messageId} (HTTP ${msgRes.status()}).`);
  }
  const msg = await msgRes.json();
  const haystack = `${msg.HTML || ''}\n${msg.Text || ''}`;

  // Link al endpoint /auth/v1/verify del Supabase local (el del botón "Confirm your email").
  const linkMatch = haystack.match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify[^\s"'<>]*/i);
  if (!linkMatch) {
    throw new Error('[mailpit] No se encontró el link de verificación en el mail.');
  }
  const link = linkMatch[0].replace(/&amp;/g, '&');
  assertLocal(link);

  // 3. Visitar el link → confirma la cuenta.
  await page.goto(link);
}
