// ─────────────────────────────────────────────────────────────────────────────
// Sentry — observabilidad de frontend para NovaProc (F07)
//
// CONTEXTO DE SALUD: esta es una app médica. Los datos del paciente son PHI
// (Ley 26.529 / Ley 25.326) y NO deben salir del navegador hacia Sentry.
// Por eso todo evento pasa por un scrub agresivo (beforeSend) y cada breadcrumb
// por beforeBreadcrumb antes de cualquier envío.
//
// Regla de oro: ante la duda, redactar. Preferimos perder telemetría a filtrar PHI.
// ─────────────────────────────────────────────────────────────────────────────
import * as Sentry from '@sentry/react';

const SCRUBBED = '[scrubbed]';
const SCRUBBED_LOG = '[scrubbed log]';

// Denylist de keys (match exacto, case-insensitive). Cubre identificadores,
// datos de contacto, datos clínicos y secretos de auth.
const DENYLIST = new Set([
  'dni', 'phone', 'email', 'full_name', 'address', 'birth_date', 'biological_sex', 'gender',
  'avatar_url', 'medical_notes', 'nhc', 'emergency_contact', 'obra_social', 'numero_afiliado',
  'plan_obra_social', 'ocupacion', 'evolution_notes', 'clinical_notes', 'reason_for_visit',
  'notes', 'cancellation_reason', 'restriction_reason', 'height', 'weight', 'bmi',
  'blood_pressure', 'heart_rate', 'temperature', 'oxygen_saturation', 'personal_illnesses',
  'surgeries', 'hospitalizations', 'allergies', 'chronic_meds', 'family_history',
  'habits_smoking', 'habits_alcohol', 'habits_physical', 'habits_diet', 'medication_name',
  'dosage', 'frequency', 'suspend_reason', 'license_number', 'matricula_emisor',
  'matricula_provincia', 'password', 'token', 'access_token', 'refresh_token', 'authorization',
  'cookie', 'apikey',
  // AUDIT-HCD-DOCS-1 #3 (HOTFIX-HCD-DOCS-1): form_data de los 5 tipos de
  // documento clínico (F-HCD-DOCS), src/schemas/clinicalDocuments.js.
  'diagnostico', 'dias_reposo', 'fecha_desde', 'fecha_hasta', 'observaciones',
  'actividad_destino', 'salvedades', 'especialidad_destino', 'motivo',
  'resumen_clinico', 'contenido', 'fecha_atencion',
  // AUDIT-T-SENTRY-DENYLIST §5(a): campos clínicos alcanzables sin colisión de
  // nombre con datos no clínicos (consultations, medications, lab_orders,
  // lab_order_items, nutrition_measurements).
  'is_private', 'route', 'start_date', 'end_date', 'notas', 'unidad', 'valor',
  'peso_kg', 'talla_cm', 'imc', 'masa_muscular_kg', 'masa_grasa_kg',
  'grasa_corporal_pct', 'circ_cintura_cm', 'circ_cadera_cm', 'circ_brazo_cm',
  'origen_tipo', 'laboratorio_origen', 'completada_el', 'completada_por',
  'nombre_libre',
]);

// Query params sensibles en URLs. La denylist ya cubre dni/email/token; sumamos
// patient_id que no es key de datos pero sí aparece en rutas.
const URL_SENSITIVE = new Set([...DENYLIST, 'patient_id']);

// Patrones de PHI en texto plano (logs de consola / bodies no-JSON):
// DNI argentino = 7-8 dígitos; email simple.
const RE_DNI = /\d{7,8}/;
const RE_EMAIL = /[\w.-]+@[\w.-]+/;

// ── Scrub recursivo de un objeto/array (mutación in-place) ───────────────────
// Reemplaza el VALOR de toda key en la denylist por "[scrubbed]" (no elimina la
// key: mantener la estructura ayuda al debugging). Recorre objetos y arrays
// anidados. Guard de referencias circulares con WeakSet.
function scrubObject(node, seen = new WeakSet()) {
  if (node === null || typeof node !== 'object') return node;
  if (seen.has(node)) return node;
  seen.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      if (item && typeof item === 'object') scrubObject(item, seen);
    }
    return node;
  }

  for (const key of Object.keys(node)) {
    if (DENYLIST.has(key.toLowerCase())) {
      node[key] = SCRUBBED;
    } else {
      const value = node[key];
      if (value && typeof value === 'object') scrubObject(value, seen);
    }
  }
  return node;
}

// UUID genérico (hex 8-4-4-4-12, sin exigir versión v4 específica).
const RE_UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_UUID_GLOBAL = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// Filtro compuesto PostgREST dentro de un valor de query: columna.operador.valor,
// uno o más separados por coma (forma real: or=(full_name.ilike.%x%,dni.ilike.%x%)).
const RE_PG_FILTER = /([a-zA-Z_][\w]*)\.([a-zA-Z]+)\.([^,()]*)/g;

// Redacta por FORMA/contenido de un valor de query param, sin mirar la clave:
// filtros compuestos PostgREST cuya columna esté en DENYLIST (solo el fragmento
// valor), y cualquier substring con forma UUID.
function scrubQueryValue(value) {
  const withFiltersScrubbed = value.replace(RE_PG_FILTER, (match, col, op) =>
    DENYLIST.has(col.toLowerCase()) ? `${col}.${op}.${SCRUBBED}` : match,
  );
  return withFiltersScrubbed.replace(RE_UUID_GLOBAL, SCRUBBED);
}

// Redacta segmentos de una ruta con forma UUID (hex 8-4-4-4-12) → [scrubbed],
// dejando el resto de la ruta intacto. Es la MISMA lógica de redacción por forma
// que scrubUrl aplica al path; se extrae acá para compartirla con event.transaction
// (scrubPHI) y los breadcrumbs de navegación (data.to/data.from), sin duplicar el regex.
function scrubPathByForm(path) {
  return path
    .split('/')
    .map((segment) => (RE_UUID_SEGMENT.test(segment) ? SCRUBBED : segment))
    .join('/');
}

// ── Scrub de una URL (path + query) ──────────────────────────────────────────
// No usamos new URL() para no romper rutas relativas; parseamos a mano y
// preservamos hash y params no sensibles. Procesa siempre path y query, haya
// o no '?' — path: segmentos con forma UUID se redactan (D3); query: claves
// en URL_SENSITIVE se redactan enteras (compat), y todo valor se redacta por
// forma/contenido vía scrubQueryValue (D1/D2).
function scrubUrl(url) {
  if (typeof url !== 'string' || url === '') return url;

  const hIndex = url.indexOf('#');
  const hash = hIndex === -1 ? '' : url.slice(hIndex);
  const withoutHash = hIndex === -1 ? url : url.slice(0, hIndex);

  const qIndex = withoutHash.indexOf('?');
  const base = qIndex === -1 ? withoutHash : withoutHash.slice(0, qIndex);
  const query = qIndex === -1 ? '' : withoutHash.slice(qIndex + 1);

  const scrubbedBase = scrubPathByForm(base);

  if (qIndex === -1) return `${scrubbedBase}${hash}`;

  const scrubbedQuery = query
    .split('&')
    .map((pair) => {
      if (pair === '') return pair;
      const eqIndex = pair.indexOf('=');
      const rawKey = eqIndex === -1 ? pair : pair.slice(0, eqIndex);
      let key;
      try {
        key = decodeURIComponent(rawKey).toLowerCase();
      } catch {
        key = rawKey.toLowerCase();
      }
      if (URL_SENSITIVE.has(key)) return `${rawKey}=${SCRUBBED}`;
      if (eqIndex === -1) return pair;
      const rawValue = pair.slice(eqIndex + 1);
      return `${rawKey}=${scrubQueryValue(rawValue)}`;
    })
    .join('&');

  return `${scrubbedBase}?${scrubbedQuery}${hash}`;
}

// ── Scrub de un body de request (string JSON, string plano u objeto) ──────────
function scrubBody(body) {
  if (body == null) return body;
  if (typeof body === 'object') return scrubObject(body);
  if (typeof body === 'string') {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = undefined;
    }
    if (parsed && typeof parsed === 'object') {
      return JSON.stringify(scrubObject(parsed));
    }
    // String no-JSON: si parece contener PHI, redactar todo el body.
    if (RE_DNI.test(body) || RE_EMAIL.test(body)) return SCRUBBED;
    return body;
  }
  return body;
}

// ── beforeSend: sanitiza el evento completo ──────────────────────────────────
export function scrubPHI(event) {
  if (!event || typeof event !== 'object') return event;
  try {
    // event.transaction: nombre de la transacción, típicamente la ruta actual
    // (/owner/hcd/<uuid>). No pasa por scrubUrl, así que se redacta acá por forma
    // de segmento (D4a). Solo path — no lleva query string.
    if (typeof event.transaction === 'string') {
      event.transaction = scrubPathByForm(event.transaction);
    }

    if (event.request) {
      if (typeof event.request.url === 'string') {
        event.request.url = scrubUrl(event.request.url);
      }
      if (event.request.data) scrubObject(event.request.data);
      if (event.request.cookies) scrubObject(event.request.cookies);
      if (event.request.headers) scrubObject(event.request.headers);
    }

    if (event.contexts && event.contexts.state) scrubObject(event.contexts.state);
    if (event.extra) scrubObject(event.extra);

    // Forzar event.user a SOLO {id, clinic_id, role}. Si Sentry agregó email,
    // username o ip_address, se descartan al reconstruir el objeto.
    // ip_address: null EXPLÍCITO (paridad con supabase/functions/_shared/sentry.ts)
    // → señal para que el ingest/Relay NO infiera la IP del socket egress. Por eso
    // event.user SIEMPRE se devuelve como objeto, exista o no originalmente.
    if (event.user && typeof event.user === 'object') {
      const { id, clinic_id, role } = event.user;
      const clean = {};
      if (id !== undefined) clean.id = id;
      if (clinic_id !== undefined) clean.clinic_id = clinic_id;
      if (role !== undefined) clean.role = role;
      clean.ip_address = null;
      event.user = clean;
    } else {
      event.user = { ip_address: null };
    }

    if (Array.isArray(event.breadcrumbs)) {
      for (const bc of event.breadcrumbs) {
        if (bc && bc.data) scrubObject(bc.data);
      }
    }
  } catch {
    // Fail-safe: si el scrub falla, descartamos el evento (null) en vez de
    // arriesgar enviar PHI sin sanitizar. Sin PHI en logs.
    console.error('[SENTRY] scrubPHI falló — evento descartado por seguridad.');
    return null;
  }
  return event;
}

// ── beforeBreadcrumb: sanitiza cada breadcrumb ───────────────────────────────
export function scrubBreadcrumb(breadcrumb) {
  if (!breadcrumb || typeof breadcrumb !== 'object') return breadcrumb;
  try {
    const { category } = breadcrumb;

    if (category === 'fetch' || category === 'xhr') {
      if (breadcrumb.data) {
        if (typeof breadcrumb.data.url === 'string') {
          breadcrumb.data.url = scrubUrl(breadcrumb.data.url);
        }
        if (breadcrumb.data.body !== undefined) {
          breadcrumb.data.body = scrubBody(breadcrumb.data.body);
        }
      }
    } else if (category === 'navigation') {
      // Breadcrumbs de navegación de cliente: data.from / data.to son rutas
      // (/owner/hcd/<uuid>) que no pasan por scrubUrl. Se redactan por forma de
      // segmento, igual que el path en scrubUrl (D4a). No se toca data.url.
      if (breadcrumb.data) {
        if (typeof breadcrumb.data.to === 'string') {
          breadcrumb.data.to = scrubPathByForm(breadcrumb.data.to);
        }
        if (typeof breadcrumb.data.from === 'string') {
          breadcrumb.data.from = scrubPathByForm(breadcrumb.data.from);
        }
      }
    } else if (category === 'console') {
      const msg = breadcrumb.message;
      if (typeof msg === 'string' && (RE_DNI.test(msg) || RE_EMAIL.test(msg))) {
        breadcrumb.message = SCRUBBED_LOG;
      }
    }
  } catch {
    return null;
  }
  return breadcrumb;
}

// ─────────────────────────────────────────────────────────────────────────────
// API pública
// ─────────────────────────────────────────────────────────────────────────────

// initSentry — inicializa el SDK. Si falta el DSN (variable crítica), NO inicializa
// y devuelve false: la app debe seguir funcionando sin observabilidad.
export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) return false;

  const environment = import.meta.env.VITE_SENTRY_ENVIRONMENT || 'unknown';
  const release = import.meta.env.VITE_APP_VERSION;
  const isProd = environment === 'production';

  try {
    Sentry.init({
      dsn,
      environment,
      release,
      integrations: [
        Sentry.browserTracingIntegration(),
        // Session Replay deshabilitado a propósito: en healthcare el DOM contiene
        // PHI y el replay capturaría pantallas con datos clínicos.
      ],
      // T-SENTRY-TRACING-OFF: en 0 a propósito — spans/transactions no pasan por scrubPHI; reactivar exige implementar beforeSendTransaction antes.
      tracesSampleRate: 0,
      // Belt-and-suspenders: replay apagado aunque no esté la integración.
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      sendDefaultPii: false,
      beforeSend(event) {
        return scrubPHI(event);
      },
      beforeBreadcrumb(breadcrumb) {
        return scrubBreadcrumb(breadcrumb);
      },
    });
    return true;
  } catch {
    // Nunca crashear la app por un fallo de init de telemetría.
    console.error('[SENTRY] init falló — la app continúa sin observabilidad.');
    return false;
  }
}

// setSentryUser — fija identidad mínima. Destructura SOLO id/clinic_id/role:
// cualquier otro campo (email, full_name, etc.) se descarta en origen.
export function setSentryUser({ id, clinic_id, role } = {}) {
  try {
    Sentry.setUser({ id, clinic_id, role });
    Sentry.setTag('id', id ?? 'unknown');
    Sentry.setTag('clinic_id', clinic_id ?? 'unknown');
    Sentry.setTag('role', role ?? 'unknown');
  } catch {
    // no-op: SDK no inicializado (DSN ausente). La app no debe verse afectada.
  }
}

// clearSentryUser — limpia identidad y tags en logout.
export function clearSentryUser() {
  try {
    Sentry.setUser(null);
    Sentry.setTag('id', undefined);
    Sentry.setTag('clinic_id', undefined);
    Sentry.setTag('role', undefined);
  } catch {
    // no-op
  }
}

// captureBusinessEvent — registra un evento de negocio (no error). El context
// se manda como extra y lo re-sanitiza beforeSend (scrubPHI) antes del envío.
export function captureBusinessEvent(message, level = 'info', context = {}) {
  try {
    Sentry.captureMessage(message, { level, extra: context });
  } catch {
    // no-op
  }
}
