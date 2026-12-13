// DEPLOY: deployar con --no-verify-jwt (config.toml: [functions.alerts-webhook]
// verify_jwt = false). Endpoint PÚBLICO que recibe webhooks de Sentry y Better
// Stack y los reformatea a mensajes de Telegram (F07.6).
//
// RUTEO INTERNO (una sola función, tres rutas por pathname):
//   POST …/alerts-webhook/sentry       → handleSentry      (auth: HMAC-SHA256)
//   POST …/alerts-webhook/betterstack  → handleBetterstack (auth: secret en query)
//   POST …/alerts-webhook/ci           → handleCi          (auth: secret en query)
//
// AUTH POR RUTA (ver auditoría Paso 0 de la tarjeta):
//   • /sentry: Sentry firma con HMAC-SHA256 sobre el raw body. El header es
//     `sentry-hook-signature`. El secret de firma es el CLIENT SECRET de la
//     Internal Integration de Sentry — el Arquitecto debe copiarlo a
//     SENTRY_WEBHOOK_SECRET (el openssl de F07.1 NO es el secret real).
//   • /betterstack: Better Stack NO firma sus webhooks salientes (no documentado).
//     Approach más seguro disponible → secret en query param, validado en tiempo
//     constante contra BETTERSTACK_WEBHOOK_SECRET.
//   • /ci: ruta genérica para workflows de GitHub Actions (T-BACKUP-REGIMEN D12).
//     Secret propio CI_WEBHOOK_SECRET — aislado del de Sentry/Better Stack, para
//     no tener que poner esas credenciales en GitHub Secrets. Mismo patrón que
//     /betterstack: query param + timingSafeEqual.
//
// SEGURIDAD: sin auth válida → 401 sin procesar. Nunca se loguea el rawBody a
// Sentry; solo metadatos (resource, origin, tgStatus). fetch a Telegram con
// AbortController + timeout 5s (en telegram.ts).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { initSentry, wrapHandler, captureBusinessEvent } from "../_shared/sentry.ts"
// F07.6 — Sentry directo para flush(): el helper _shared no expone flush. Misma
// versión que _shared/sentry.ts y que el P7 de send-recovery-email. Esta función
// ES el canal de alertas: si sus propios eventos se pierden al congelarse el
// isolate, perdemos visibilidad de fallos del canal → garantizamos entrega.
import * as Sentry from "npm:@sentry/deno@^10"
import { getCorsHeaders, handleCorsPreflightRequest } from "../_shared/cors.ts"
import { hmacSha256Hex, timingSafeEqual } from "./hmac.ts"
import { sendTelegram, escapeMd } from "./telegram.ts"

initSentry("alerts-webhook")

// ── Helpers de navegación defensiva sobre JSON arbitrario (sin `any`) ─────────
function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {}
}

// firstStr — primer valor que sea string no vacío entre los candidatos.
function firstStr(...vals: unknown[]): string {
  for (const v of vals) {
    if (typeof v === "string" && v.length > 0) return v
  }
  return ""
}

// escapeMdUrl — escape para el DESTINO de un link inline de MarkdownV2. Adentro
// de `(...)` Telegram solo admite `)` y `\` escapados; pasar el URL por escapeMd
// (que escapa `-`, `.`, `=`, `_`…) rompería el destino. Para texto visible se
// sigue usando escapeMd de telegram.ts.
function escapeMdUrl(s: string): string {
  return String(s ?? "").replace(/[\\)]/g, "\\$&")
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  cors: Record<string, string>,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", ...extra },
  })
}

serve(wrapHandler("alerts-webhook", async (req) => {
  const cors = getCorsHeaders(req)

  // Preflight CORS (lo arma el shared). No es el caso relevante para un webhook
  // server-to-server, pero respetamos la convención de health.
  const corsResponse = handleCorsPreflightRequest(req)
  if (corsResponse) return corsResponse

  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, cors, { Allow: "POST" })
  }

  const route = new URL(req.url).pathname.split("/").pop()
  // rawBody leído UNA vez: la firma HMAC se valida sobre estos bytes exactos.
  const rawBody = await req.text()

  if (route === "sentry") return await handleSentry(req, rawBody, cors)
  if (route === "betterstack") return await handleBetterstack(req, rawBody, cors)
  if (route === "ci") return await handleCi(req, rawBody, cors)

  return jsonResponse({ ok: false, error: "not_found" }, 404, cors)
}))

// ─────────────────────────────────────────────────────────────────────────────
// /sentry — verificación HMAC-SHA256 sobre el raw body con el Client Secret.
// ─────────────────────────────────────────────────────────────────────────────
async function handleSentry(req: Request, rawBody: string, cors: Record<string, string>): Promise<Response> {
  const signature = req.headers.get("sentry-hook-signature") ?? ""
  const resource = req.headers.get("sentry-hook-resource") ?? "unknown"
  const secret = Deno.env.get("SENTRY_WEBHOOK_SECRET") ?? ""

  if (!signature || !secret) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401, cors)
  }

  const expected = await hmacSha256Hex(secret, rawBody)
  if (!timingSafeEqual(signature, expected)) {
    // Solo metadato (resource), nunca el rawBody ni la firma.
    captureBusinessEvent("Sentry webhook signature invalid", "error", { resource })
    // flush best-effort antes del return; un fallo de flush no cambia el 401.
    try { await Sentry.flush(2000) } catch { /* nunca romper por telemetría */ }
    return jsonResponse({ ok: false, error: "invalid_signature" }, 401, cors)
  }

  // Parseo defensivo: el shape varía por resource (issue / event_alert / error…).
  let parsed: unknown = {}
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    parsed = {}
  }
  const data = asRecord(asRecord(parsed).data)
  // El nodo de interés está en data.event (alerts), data.issue o data.error.
  const node = Object.keys(asRecord(data.event)).length
    ? asRecord(data.event)
    : Object.keys(asRecord(data.issue)).length
    ? asRecord(data.issue)
    : Object.keys(asRecord(data.error)).length
    ? asRecord(data.error)
    : data

  const title = firstStr(node.title, asRecord(parsed).message) || "Evento de Sentry"
  const level = firstStr(node.level, data.level) || "error"
  const projectSlug = firstStr(
    asRecord(node.project).slug,
    typeof node.project === "string" ? node.project : "",
    asRecord(parsed).project_slug,
  ) || "unknown"
  const webUrl = firstStr(node.web_url, node.permalink, node.url)

  const lines = [
    "🚨 *Sentry alert*",
    `*${escapeMd(title)}*`,
    `Proyecto: ${escapeMd(projectSlug)}`,
    `Nivel: ${escapeMd(level)}`,
    `Recurso: ${escapeMd(resource)}`,
  ]
  if (webUrl) lines.push(escapeMd(webUrl))

  const tg = await sendTelegram(lines.join("\n"))
  if (!tg.ok) {
    captureBusinessEvent("Telegram sendMessage failed", "error", { origin: "sentry", tgStatus: tg.status })
    // flush best-effort antes del return; un fallo de flush no cambia el 500.
    try { await Sentry.flush(2000) } catch { /* nunca romper por telemetría */ }
    return jsonResponse({ ok: false, error: "telegram_failed" }, 500, cors)
  }

  return jsonResponse({ ok: true }, 200, cors)
}

// ─────────────────────────────────────────────────────────────────────────────
// /betterstack — auth por secret en query param (Better Stack NO firma).
// ─────────────────────────────────────────────────────────────────────────────
async function handleBetterstack(req: Request, rawBody: string, cors: Record<string, string>): Promise<Response> {
  const provided = new URL(req.url).searchParams.get("secret") ?? ""
  const secret = Deno.env.get("BETTERSTACK_WEBHOOK_SECRET") ?? ""

  if (!provided || !secret || !timingSafeEqual(provided, secret)) {
    captureBusinessEvent("Better Stack webhook auth failed", "error", {})
    // flush best-effort antes del return; un fallo de flush no cambia el 401.
    try { await Sentry.flush(2000) } catch { /* nunca romper por telemetría */ }
    return jsonResponse({ ok: false, error: "unauthorized" }, 401, cors)
  }

  let parsed: unknown = {}
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    parsed = {}
  }
  const data = asRecord(asRecord(parsed).data)
  const type = firstStr(data.type) || "incident"
  const attrs = asRecord(data.attributes)
  const name = firstStr(attrs.name) || "Incidente"
  const url = firstStr(attrs.url)
  const startedAt = firstStr(attrs.started_at)
  const resolved = type === "incident.resolved" || firstStr(attrs.resolved_at).length > 0

  const emoji = resolved ? "✅" : "🔴"
  const estado = resolved ? "Resuelto" : "Activo"

  const lines = [
    `${emoji} *Better Stack*`,
    `*${escapeMd(name)}*`,
    `Estado: ${escapeMd(estado)}`,
  ]
  if (startedAt) lines.push(`Inicio: ${escapeMd(startedAt)}`)
  if (url) lines.push(escapeMd(url))

  const tg = await sendTelegram(lines.join("\n"))
  if (!tg.ok) {
    captureBusinessEvent("Telegram sendMessage failed", "error", { origin: "betterstack", tgStatus: tg.status })
    // flush best-effort antes del return; un fallo de flush no cambia el 500.
    try { await Sentry.flush(2000) } catch { /* nunca romper por telemetría */ }
    return jsonResponse({ ok: false, error: "telegram_failed" }, 500, cors)
  }

  return jsonResponse({ ok: true }, 200, cors)
}

// ─────────────────────────────────────────────────────────────────────────────
// /ci — ruta genérica para workflows de GitHub Actions (T-BACKUP-REGIMEN D12).
// Auth por secret en query param con secret propio (CI_WEBHOOK_SECRET), mismo
// patrón que /betterstack. La consume el workflow de respaldos cifrados en su
// step de alerta (`always() && job.status != 'success'`, audit post D-1); el
// prefijo "CI" distingue el mensaje de Sentry/Better Stack.
// ─────────────────────────────────────────────────────────────────────────────

// Único prefijo admitido para renderizar `run_url` como link clickeable. Local a
// /ci: las otras dos rutas reciben su URL de un proveedor autenticado, esta la
// recibe del body. Se puede estrechar hasta el repo concreto sin tocar nada más.
const RUN_URL_PREFIX = "https://github.com/"

async function handleCi(req: Request, rawBody: string, cors: Record<string, string>): Promise<Response> {
  const secret = Deno.env.get("CI_WEBHOOK_SECRET") ?? ""

  // Fail-closed: si el Edge secret no está seteado no hay con qué validar, y
  // aceptar sin validar convertiría la ruta en un endpoint público de spam al
  // canal de alertas. 500 y no se procesa nada (se distingue del 401 a propósito:
  // es un error de configuración nuestro, no del caller).
  if (!secret) {
    captureBusinessEvent("CI webhook secret not configured", "error", {})
    // flush best-effort antes del return; un fallo de flush no cambia el 500.
    try { await Sentry.flush(2000) } catch { /* nunca romper por telemetría */ }
    return jsonResponse({ ok: false, error: "not_configured" }, 500, cors)
  }

  const provided = new URL(req.url).searchParams.get("secret") ?? ""
  if (!provided || !timingSafeEqual(provided, secret)) {
    // SIN flush acá a propósito (audit post C-1): /ci es público y su URL es
    // adivinable, así que este camino lo dispara cualquiera. Un flush bloqueante
    // de 2s por request no autenticado convierte la ruta en un amplificador
    // contra el propio canal de alertas del régimen de respaldos: quema cuota de
    // Sentry, ahoga las alertas reales en ruido y consume wall-clock de la
    // función. El evento se captura igual y sale con el flush del siguiente
    // request legítimo o al cerrar el isolate. El flush SÍ se mantiene en el
    // camino de telegram_failed, donde el evento es raro y valioso.
    captureBusinessEvent("CI webhook auth failed", "error", {})
    return jsonResponse({ ok: false, error: "unauthorized" }, 401, cors)
  }

  // Parseo defensivo: todo opcional salvo `title`.
  let parsed: unknown = {}
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    parsed = {}
  }
  const body = asRecord(parsed)
  const title = firstStr(body.title)
  if (!title) {
    return jsonResponse({ ok: false, error: "missing_title" }, 400, cors)
  }
  // Cualquier cosa que no sea exactamente "success" cuenta como fallo: el uso
  // primario de la ruta es alertar, y errar hacia 🔴 es el lado seguro.
  const success = firstStr(body.status) === "success"
  const message = firstStr(body.message)
  const runUrl = firstStr(body.run_url)
  // Allowlist de prefijo (audit post C-2). El texto visible del link es siempre
  // la constante "Ver run" y el destino venía enteramente del body: un caller con
  // el secret podía emitir un mensaje idéntico a una alerta real del régimen cuyo
  // link fuera a cualquier lado, contra un canal que por diseño confía en lo que
  // llega. El escapado no alcanza — el problema no es el markup, es el destino.
  // Fuera de la allowlist NO se pierde la información: se renderiza como texto
  // plano escapado, que informa sin ofrecer nada para clickear.
  const safeRunUrl = runUrl.startsWith(RUN_URL_PREFIX) ? runUrl : ""

  const lines = [
    `${success ? "✅" : "🔴"} *CI*`,
    `*${escapeMd(title)}*`,
  ]
  if (message) lines.push(escapeMd(message))
  if (safeRunUrl) lines.push(`[Ver run](${escapeMdUrl(safeRunUrl)})`)
  else if (runUrl) lines.push(escapeMd(runUrl))

  const tg = await sendTelegram(lines.join("\n"))
  if (!tg.ok) {
    captureBusinessEvent("Telegram sendMessage failed", "error", { origin: "ci", tgStatus: tg.status })
    // flush best-effort antes del return; un fallo de flush no cambia el 500.
    try { await Sentry.flush(2000) } catch { /* nunca romper por telemetría */ }
    return jsonResponse({ ok: false, error: "telegram_failed" }, 500, cors)
  }

  return jsonResponse({ ok: true }, 200, cors)
}
