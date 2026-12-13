/**
 * Template canónico de importación masiva de pacientes (F14.1, D1/D2/D9/D12).
 *
 * Fuente única de verdad del orden y nombre de columnas del CSV. El match de
 * header es exacto (case-insensitive, sin tildes) — no se aceptan alias. Las
 * 9 columnas deben estar todas presentes en el archivo (aunque una fila deje
 * alguna vacía cuando el campo es opcional); faltantes o columnas desconocidas
 * son un error global de archivo, no de fila (ver csvImport.js).
 */

// Orden exacto del template (D1). No reordenar sin actualizar
// public/plantilla-importacion-pacientes.csv en simultáneo.
export const CSV_HEADERS = [
  'dni',
  'nombre',
  'apellido',
  'fecha_nacimiento',
  'email',
  'sin_portal',
  'telefono',
  'obra_social',
  'numero_afiliado',
];

// Campos cuyo VALOR es obligatorio en toda fila. `email` queda afuera: su
// obligatoriedad es condicional a `sin_portal` (D9), se valida en
// src/schemas/importPaciente.js, no acá.
export const CSV_ROW_REQUIRED_FIELDS = ['dni', 'nombre', 'apellido', 'fecha_nacimiento'];

export const CSV_DELIMITER = ';';

/** Normaliza un nombre de header para el match: minúsculas, sin tildes, sin espacios extremos. */
export function normalizeHeaderName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
}

const NORMALIZED_TO_CANONICAL = new Map(CSV_HEADERS.map((h) => [normalizeHeaderName(h), h]));

/**
 * Valida los headers crudos de un archivo contra el template canónico.
 * Devuelve `headerMap` (header crudo → nombre canónico) para remapear cada
 * fila parseada antes de la validación Zod.
 */
export function validateHeaders(rawHeaders) {
  const seenCanonical = new Set();
  const headerMap = new Map();
  const unknown = [];

  for (const raw of rawHeaders ?? []) {
    const canonical = NORMALIZED_TO_CANONICAL.get(normalizeHeaderName(raw));
    if (!canonical) {
      unknown.push(raw);
      continue;
    }
    headerMap.set(raw, canonical);
    seenCanonical.add(canonical);
  }

  const missing = CSV_HEADERS.filter((h) => !seenCanonical.has(h));

  return {
    ok: missing.length === 0 && unknown.length === 0,
    missing,
    unknown,
    headerMap,
  };
}
