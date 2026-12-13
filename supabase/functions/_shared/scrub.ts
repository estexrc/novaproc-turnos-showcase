// ─────────────────────────────────────────────────────────────────────────────
// Scrub de PHI — primitivas de sanitización para Edge Functions (F07.3)
//
// CONTEXTO DE SALUD: esta es una app médica. Los datos del paciente son PHI
// (Ley 26.529 / Ley 25.326) y NO deben salir hacia Sentry. Estas funciones son
// el espejo en Deno de las del frontend (src/lib/sentry.js): misma denylist,
// misma semántica de redacción.
//
// Regla de oro: ante la duda, redactar. Preferimos perder telemetría a filtrar PHI.
//
// Responsabilidad ÚNICA de este módulo: las primitivas puras de scrub
// (denylist + objeto + URL). La integración con el SDK de Sentry vive en
// sentry.ts.
// ─────────────────────────────────────────────────────────────────────────────

const SCRUBBED = "[scrubbed]";

// Denylist de keys (match exacto, case-insensitive). MISMA lista que el frontend
// (src/lib/sentry.js) y §4.4 de docs/.../F07-monitoreo-observabilidad.md.
// Cubre identificadores, datos de contacto, datos clínicos y secretos de auth.
export const DENYLIST = new Set<string>([
  "dni", "phone", "email", "full_name", "address", "birth_date", "biological_sex", "gender",
  "avatar_url", "medical_notes", "nhc", "emergency_contact", "obra_social", "numero_afiliado",
  "plan_obra_social", "ocupacion", "evolution_notes", "clinical_notes", "reason_for_visit",
  "notes", "cancellation_reason", "restriction_reason", "height", "weight", "bmi",
  "blood_pressure", "heart_rate", "temperature", "oxygen_saturation", "personal_illnesses",
  "surgeries", "hospitalizations", "allergies", "chronic_meds", "family_history",
  "habits_smoking", "habits_alcohol", "habits_physical", "habits_diet", "medication_name",
  "dosage", "frequency", "suspend_reason", "license_number", "matricula_emisor",
  "matricula_provincia", "password", "token", "access_token", "refresh_token", "authorization",
  "cookie", "apikey",
  // AUDIT-HCD-DOCS-1 #3 (HOTFIX-HCD-DOCS-1): form_data de los 5 tipos de
  // documento clínico (F-HCD-DOCS), src/schemas/clinicalDocuments.js.
  "diagnostico", "dias_reposo", "fecha_desde", "fecha_hasta", "observaciones",
  "actividad_destino", "salvedades", "especialidad_destino", "motivo",
  "resumen_clinico", "contenido", "fecha_atencion",
  // AUDIT-T-SENTRY-DENYLIST §5(a): campos clínicos alcanzables sin colisión de
  // nombre con datos no clínicos (consultations, medications, lab_orders,
  // lab_order_items, nutrition_measurements).
  "is_private", "route", "start_date", "end_date", "notas", "unidad", "valor",
  "peso_kg", "talla_cm", "imc", "masa_muscular_kg", "masa_grasa_kg",
  "grasa_corporal_pct", "circ_cintura_cm", "circ_cadera_cm", "circ_brazo_cm",
  "origen_tipo", "laboratorio_origen", "completada_el", "completada_por",
  "nombre_libre",
]);

// Query params sensibles en URLs. La denylist ya cubre dni/email/token; sumamos
// patient_id, que no es key de datos pero sí aparece en rutas.
const URL_SENSITIVE = new Set<string>([...DENYLIST, "patient_id"]);

// ── Scrub recursivo de un objeto/array (mutación in-place) ───────────────────
// Reemplaza el VALOR de toda key en la denylist por "[scrubbed]" (no elimina la
// key: mantener la estructura ayuda al debugging). Recorre objetos y arrays
// anidados sin límite de profundidad. Guard de referencias circulares con
// WeakSet (paridad con src/lib/sentry.js).
export function scrubObject(obj: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (obj === null || typeof obj !== "object") return obj;
  if (seen.has(obj)) return obj;
  seen.add(obj);

  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (item && typeof item === "object") scrubObject(item, seen);
    }
    return obj;
  }

  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (DENYLIST.has(key.toLowerCase())) {
      record[key] = SCRUBBED;
    } else {
      const value = record[key];
      if (value && typeof value === "object") scrubObject(value, seen);
    }
  }
  return obj;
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
function scrubQueryValue(value: string): string {
  const withFiltersScrubbed = value.replace(RE_PG_FILTER, (match, col: string, op: string) =>
    DENYLIST.has(col.toLowerCase()) ? `${col}.${op}.${SCRUBBED}` : match,
  );
  return withFiltersScrubbed.replace(RE_UUID_GLOBAL, SCRUBBED);
}

// ── Scrub de una URL (path + query) ──────────────────────────────────────────
// No usamos new URL() para no romper rutas relativas: parseamos a mano y
// preservamos hash y params no sensibles. Procesa siempre path y query, haya
// o no '?' — path: segmentos con forma UUID se redactan (D3); query: claves
// en URL_SENSITIVE se redactan enteras (compat: dni, email, token, patient_id,
// etc), y todo valor se redacta por forma/contenido vía scrubQueryValue (D1/D2).
export function scrubUrl(url: string): string {
  if (typeof url !== "string" || url === "") return url;

  const hIndex = url.indexOf("#");
  const hash = hIndex === -1 ? "" : url.slice(hIndex);
  const withoutHash = hIndex === -1 ? url : url.slice(0, hIndex);

  const qIndex = withoutHash.indexOf("?");
  const base = qIndex === -1 ? withoutHash : withoutHash.slice(0, qIndex);
  const query = qIndex === -1 ? "" : withoutHash.slice(qIndex + 1);

  const scrubbedBase = base
    .split("/")
    .map((segment) => (RE_UUID_SEGMENT.test(segment) ? SCRUBBED : segment))
    .join("/");

  if (qIndex === -1) return `${scrubbedBase}${hash}`;

  const scrubbedQuery = query
    .split("&")
    .map((pair) => {
      if (pair === "") return pair;
      const eqIndex = pair.indexOf("=");
      const rawKey = eqIndex === -1 ? pair : pair.slice(0, eqIndex);
      let key: string;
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
    .join("&");

  return `${scrubbedBase}?${scrubbedQuery}${hash}`;
}
