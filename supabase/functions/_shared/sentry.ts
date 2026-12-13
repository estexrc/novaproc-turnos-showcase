// ─────────────────────────────────────────────────────────────────────────────
// Sentry — observabilidad de Edge Functions para NovaProc (F07.3)
//
// Las Edge Functions corren en Deno. Usamos @sentry/deno (NUNCA @sentry/node).
// Todo evento pasa por un scrub agresivo (beforeSend) y cada breadcrumb por
// beforeBreadcrumb antes de cualquier envío — espejo del frontend.
//
// Aislamiento: si falta el DSN o Sentry.init falla, la función DEBE seguir
// operando sin instrumentación. Nunca rompemos negocio por telemetría.
// ─────────────────────────────────────────────────────────────────────────────
import * as Sentry from "npm:@sentry/deno@^10";
import { scrubObject, scrubUrl } from "./scrub.ts";

const SCRUBBED_LOG = "[scrubbed log]";

// Patrones de PHI en texto plano (mensajes de breadcrumbs tipo console):
// DNI argentino = 7-8 dígitos; email simple.
const RE_DNI = /\d{7,8}/;
const RE_EMAIL = /[\w.-]+@[\w.-]+/;

// Valor de redacción, consistente con la DENYLIST de scrub.ts ("[scrubbed]").
const SCRUBBED = "[scrubbed]";

// Headers que transportan la IP de cliente/proxy. La DENYLIST general cubre
// authorization/cookie/apikey, pero NO estos: se scrubean explícitamente acá.
const IP_HEADERS = new Set<string>([
  "x-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
  "x-client-ip",
  "true-client-ip",
]);

// scrubIpHeaders — redacta in-place los headers que llevan IP. Mantiene la key y
// reemplaza el valor por "[scrubbed]" (consistente con DENYLIST). Soporta los dos
// shapes posibles de headers en un evento Sentry: objeto { key: value } o array
// de pares [key, value].
function scrubIpHeaders(headers: unknown): void {
  if (!headers || typeof headers !== "object") return;
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (
        Array.isArray(pair) &&
        typeof pair[0] === "string" &&
        IP_HEADERS.has(pair[0].toLowerCase())
      ) {
        pair[1] = SCRUBBED;
      }
    }
    return;
  }
  const rec = headers as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (IP_HEADERS.has(key.toLowerCase())) rec[key] = SCRUBBED;
  }
}

// ── beforeSend: sanitiza el evento completo ──────────────────────────────────
// Aplica scrubObject a request / contexts / extra / breadcrumbs y fuerza
// event.user a SOLO { id, clinic_id, role }. Fail-safe: si el scrub explota,
// descartamos el evento (null) en vez de arriesgar PHI sin sanitizar.
function scrubEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent | null {
  if (!event || typeof event !== "object") return event;
  try {
    // Acceso laxo: el shape de un evento Sentry es dinámico.
    // deno-lint-ignore no-explicit-any
    const e = event as unknown as Record<string, any>;

    if (e.request) {
      if (typeof e.request.url === "string") e.request.url = scrubUrl(e.request.url);
      // Cubre data, cookies y headers (authorization/cookie/apikey están en la denylist).
      scrubObject(e.request);
      // La DENYLIST no incluye headers de IP (x-forwarded-for, x-real-ip, etc.):
      // los redactamos explícitamente acá.
      scrubIpHeaders(e.request.headers);
    }
    if (e.contexts) scrubObject(e.contexts);
    if (e.extra) scrubObject(e.extra);
    if (Array.isArray(e.breadcrumbs)) scrubObject(e.breadcrumbs);

    // Forzar identidad mínima. Si Sentry agregó email/username/ip_address, se
    // descartan al reconstruir el objeto.
    if (e.user && typeof e.user === "object") {
      const { id, clinic_id, role } = e.user;
      const clean: Record<string, unknown> = {};
      if (id !== undefined) clean.id = id;
      if (clinic_id !== undefined) clean.clinic_id = clinic_id;
      if (role !== undefined) clean.role = role;
      // Defense-in-depth: la reconstrucción por allowlist ya excluye estos campos,
      // pero los borramos explícitamente para que ningún ip_address/geo/email/
      // username/name sobreviva si alguien hace Sentry.setUser({...}) con esos
      // campos por error, o si esta reconstrucción cambiara a un spread.
      // OJO: borrar ip_address NO frena el geoip server-side de Sentry (la IP de
      // São Paulo viene del ingest, no del payload). Esto sólo sella la IP que
      // pudiera viajar EN el payload. El fix server-side va aparte.
      delete clean.ip_address;
      delete clean.geo;
      delete clean.email;
      delete clean.username;
      delete clean.name;
      // ip_address: null EXPLÍCITO → señal documentada para que el ingest/Relay NO
      // infiera la IP del socket egress (AWS sa-east-1 → São Paulo). Debe ser null,
      // nunca undefined / "" / ausente. Por eso e.user SIEMPRE se devuelve como
      // objeto (ya no undefined) cuando event.user existía originalmente.
      clean.ip_address = null;
      e.user = clean;
    } else {
      // Aun si Sentry no seteó user, forzamos { ip_address: null } para disparar
      // el opt-out de geoip server-side.
      e.user = { ip_address: null };
    }

    return event;
  } catch {
    // Sin PHI en logs: solo señalamos que se descartó por seguridad.
    console.error("[sentry-edge] scrub falló — evento descartado por seguridad.");
    return null;
  }
}

// ── beforeBreadcrumb: sanitiza cada breadcrumb ───────────────────────────────
// @sentry/deno@10 SÍ soporta beforeBreadcrumb (opción de cliente del core).
// fetch/xhr → scrub de url y data; console → redacta mensajes con PHI por regex.
function scrubBreadcrumb(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb | null {
  if (!breadcrumb || typeof breadcrumb !== "object") return breadcrumb;
  try {
    // deno-lint-ignore no-explicit-any
    const bc = breadcrumb as Record<string, any>;
    const category = bc.category;

    if (category === "fetch" || category === "xhr") {
      if (bc.data) {
        if (typeof bc.data.url === "string") bc.data.url = scrubUrl(bc.data.url);
        scrubObject(bc.data);
      }
    } else if (category === "console") {
      const msg = bc.message;
      if (typeof msg === "string" && (RE_DNI.test(msg) || RE_EMAIL.test(msg))) {
        bc.message = SCRUBBED_LOG;
      }
    }
    return breadcrumb;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// API pública
// ─────────────────────────────────────────────────────────────────────────────

// initSentry — inicializa el SDK para una Edge Function. Si falta SENTRY_DSN_EDGE,
// NO inicializa y devuelve false: la función opera sin observabilidad. Cualquier
// fallo de init queda contenido (aislamiento) y tampoco rompe la función.
export function initSentry(serviceName: string): boolean {
  const dsn = Deno.env.get("SENTRY_DSN_EDGE");
  if (!dsn) return false;

  try {
    Sentry.init({
      dsn,
      // SENTRY_ENVIRONMENT_EDGE (T-STAGING-ENV.1): permite un tercer estado ("staging")
      // sin tocar el binario local/production de hoy. Sin la var (o vacía), fallback
      // EXACTO a la detección previa — PROD no cambia de comportamiento.
      environment: Deno.env.get("SENTRY_ENVIRONMENT_EDGE") ||
        (Deno.env.get("SUPABASE_URL")?.includes("localhost") ? "local" : "production"),
      tracesSampleRate: 0.1,
      // DenoServe + GlobalHandlers auto-capturan errores en paralelo a wrapHandler;
      // Dedupe conservaba el evento auto (sin tag function / con user.geo del req)
      // y descartaba el nuestro. Los filtramos para que el ÚNICO path de captura
      // sea wrapHandler. Trade-off documentado en el reporte (rejections fuera del
      // handler ya no se auto-capturan).
      integrations: (defaultIntegrations) =>
        defaultIntegrations.filter(
          (integration) => !["DenoServe", "GlobalHandlers"].includes(integration.name)
        ),
      sendDefaultPii: false,
      beforeSend: (event) => {
        // Tag inyectado por evento (closure sobre serviceName): beforeSend corre
        // sobre TODO evento que sale del SDK, sin depender del scope activo. Spread
        // primero para no pisar tags previas; nuestro function va al final.
        event.tags = { ...event.tags, function: serviceName };
        return scrubEvent(event);
      },
      beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
    });
    Sentry.getGlobalScope().setTag("function", serviceName);
    return true;
  } catch {
    // Aislamiento de errores: DSN inválido u otro fallo de init → seguimos sin Sentry.
    console.error("[sentry-edge] init falló — la función continúa sin observabilidad.");
    return false;
  }
}

// wrapHandler — envuelve el handler de (Deno.)serve. Captura cualquier excepción
// que escape al handler, la manda a Sentry (con el tag de la función) y la
// re-lanza: el runtime responde igual que antes → contrato público intacto.
export function wrapHandler(
  serviceName: string,
  handler: (req: Request) => Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    try {
      return await handler(req);
    } catch (err) {
      try {
        Sentry.withScope((scope) => {
          scope.setTag("function", serviceName);
          Sentry.captureException(err);
        });
        // En edge el isolate puede congelarse al terminar: forzamos el envío.
        await Sentry.flush(2000);
      } catch {
        // Nunca dejar que un fallo de Sentry rompa la función.
      }
      throw err;
    }
  };
}

// captureBusinessEvent — registra un evento de negocio (no excepción). El context
// se clona en profundidad y se scrubea antes de enviarse; beforeSend lo vuelve a
// sanitizar como defensa en profundidad. No-op si el SDK no está inicializado.
export function captureBusinessEvent(
  message: string,
  level: "warning" | "error",
  context?: Record<string, unknown>,
): void {
  try {
    let safeContext: Record<string, unknown> | undefined = undefined;
    if (context) {
      try {
        safeContext = scrubObject(structuredClone(context)) as Record<string, unknown>;
      } catch {
        // Si no se puede clonar/scrubear, preferimos no mandar context.
        safeContext = undefined;
      }
    }
    Sentry.captureMessage(message, { level, extra: safeContext });
  } catch {
    // no-op: SDK no inicializado o fallo de captura. No rompe la función.
  }
}
