// Helper de envío a Telegram para alerts-webhook (F07.6).
// Reformatea alertas de Sentry / Better Stack a mensajes de Telegram.

// Set de caracteres especiales de MarkdownV2 (doc oficial de Telegram Bot API).
// `-` va primero en la clase para que sea literal; `]` escapado. Todo texto
// dinámico DEBE pasar por escapeMd antes de inyectarse al template.
const MD_V2_SPECIAL = /[-_*[\]()~`>#+=|{}.!]/g

// escapeMd — escapa los chars reservados de MarkdownV2 con `\`. Coacciona a string
// por defensa (un campo numérico/undefined no debe romper el envío).
export function escapeMd(s: string): string {
  return String(s ?? "").replace(MD_V2_SPECIAL, "\\$&")
}

// sendTelegram — POST a la Bot API con timeout duro de 5s vía AbortController.
// Devuelve { ok, status } sin lanzar: el caller decide si emite captureBusinessEvent.
// status 0 = no se llegó a enviar (sin credenciales, timeout o error de red).
export async function sendTelegram(text: string): Promise<{ ok: boolean; status: number }> {
  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? ""
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID") ?? ""
  if (!botToken || !chatId) {
    console.error("[alerts-webhook] Falta TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID")
    return { ok: false, status: 0 }
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "MarkdownV2",
        disable_web_page_preview: false,
      }),
      signal: controller.signal,
    })
    return { ok: resp.ok, status: resp.status }
  } catch {
    // Abort (timeout) o error de red. No logueamos el texto (puede traer detalle
    // de la alerta); solo señalamos el fallo con status 0.
    console.error("[alerts-webhook] sendTelegram falló (timeout o red)")
    return { ok: false, status: 0 }
  } finally {
    clearTimeout(timeout)
  }
}
