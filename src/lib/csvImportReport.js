/**
 * Reporte descargable de la importación masiva de pacientes (F14.4).
 *
 * "El archivo original anotado": una fila de salida por cada fila del CSV de
 * entrada, con las 9 columnas del template canónico (valores crudos, tal
 * como los tipeó la clínica — `filasCrudas` de `csvImport.js`, F14.4) más
 * `resultado` (vocabulario cerrado) y `detalle` (motivo(s), " | " si hay
 * más de uno). Client-side puro, sin llamadas a la DB — el merge por nro de
 * fila usa únicamente el estado que el wizard ya tiene en memoria.
 */
import { CSV_HEADERS, CSV_DELIMITER } from './csvImportTemplate.js';
import { formatDateLocal } from './utils.js';

/** Vocabulario cerrado de `resultado` (documentado en F14.4). */
export const RESULTADO = {
  INSERTADA: 'insertada',
  INSERTADA_CON_WARNING: 'insertada_con_warning',
  DUPLICADA_EN_ARCHIVO: 'duplicada_en_archivo',
  DUPLICADA_EXISTENTE: 'duplicada_existente',
  RECHAZADA_VALIDACION: 'rechazada_validacion',
  RECHAZADA_IMPORT: 'rechazada_import',
};

/** Mapea `warnings[].tipo` del RPC (F14.2) a texto legible. */
export const WARNING_LABELS = {
  sin_match_cobertura: 'Obra social sin coincidencia en el catálogo — entra sin cobertura.',
  falta_numero_afiliado: 'Tiene cobertura pero falta el número de afiliado.',
};

const REPORT_COLUMNS = [...CSV_HEADERS, 'resultado', 'detalle'];

// Acoplado al texto exacto que arma csvImport.js para el dedup intra-archivo
// (línea `DNI duplicado dentro del archivo...`) — es la única forma de
// distinguir "duplicada en archivo" de "rechazada por validación" dentro de
// `errores` sin agregarle un discriminador nuevo a csvImport.js.
const DUP_EN_ARCHIVO_RE = /^DNI duplicado dentro del archivo/;

function agruparErrores(errores) {
  const validacion = new Map();
  const dupArchivo = new Map();
  for (const e of errores) {
    if (e.campo === 'dni' && DUP_EN_ARCHIVO_RE.test(e.motivo)) {
      dupArchivo.set(e.fila, e.motivo);
      continue;
    }
    if (!validacion.has(e.fila)) validacion.set(e.fila, []);
    validacion.get(e.fila).push(e.motivo);
  }
  return { validacion, dupArchivo };
}

function filaAColumnas(filasCrudas, fila) {
  const raw = filasCrudas.get(fila) || {};
  const cols = {};
  for (const h of CSV_HEADERS) cols[h] = raw[h] ?? '';
  return cols;
}

/**
 * Reporte del paso 3 (Revisión) — solo filas rechazadas por validación o
 * duplicadas dentro del archivo. No depende de la respuesta del RPC.
 */
export function buildValidationReportRows({ filasCrudas, errores }) {
  const { validacion, dupArchivo } = agruparErrores(errores);
  const filas = [...new Set([...validacion.keys(), ...dupArchivo.keys()])].sort((a, b) => a - b);

  return filas.map((fila) => {
    const esDupArchivo = dupArchivo.has(fila);
    return {
      ...filaAColumnas(filasCrudas, fila),
      resultado: esDupArchivo ? RESULTADO.DUPLICADA_EN_ARCHIVO : RESULTADO.RECHAZADA_VALIDACION,
      detalle: esDupArchivo ? dupArchivo.get(fila) : validacion.get(fila).join(' | '),
    };
  });
}

/**
 * Reporte del paso 4 (Resultado) — el archivo completo anotado, una fila por
 * cada fila de entrada, clasificada contra `errores` (validación + dedup
 * intra-archivo) y la respuesta del RPC `import_patients` (duplicadas,
 * rechazadas, warnings). Toda fila que no cae en ninguna de esas categorías
 * fue insertada limpia.
 */
export function buildFullReportRows({ filasCrudas, errores, reporte }) {
  const { validacion, dupArchivo } = agruparErrores(errores);

  const warningsPorFila = new Map();
  for (const w of reporte?.warnings ?? []) {
    if (!warningsPorFila.has(w.fila)) warningsPorFila.set(w.fila, []);
    warningsPorFila.get(w.fila).push(WARNING_LABELS[w.tipo] || w.tipo);
  }
  const duplicadaExistentePorFila = new Map((reporte?.duplicadas ?? []).map((d) => [d.fila, d.dni]));
  const rechazadaImportPorFila = new Map((reporte?.rechazadas ?? []).map((r) => [r.fila, r.motivo]));

  const filas = [...filasCrudas.keys()].sort((a, b) => a - b);

  return filas.map((fila) => {
    let resultado;
    let detalle = '';

    if (dupArchivo.has(fila)) {
      resultado = RESULTADO.DUPLICADA_EN_ARCHIVO;
      detalle = dupArchivo.get(fila);
    } else if (validacion.has(fila)) {
      resultado = RESULTADO.RECHAZADA_VALIDACION;
      detalle = validacion.get(fila).join(' | ');
    } else if (duplicadaExistentePorFila.has(fila)) {
      resultado = RESULTADO.DUPLICADA_EXISTENTE;
      detalle = `Ya existe un paciente con DNI ${duplicadaExistentePorFila.get(fila)} en la institución destino.`;
    } else if (rechazadaImportPorFila.has(fila)) {
      resultado = RESULTADO.RECHAZADA_IMPORT;
      detalle = rechazadaImportPorFila.get(fila);
    } else if (warningsPorFila.has(fila)) {
      resultado = RESULTADO.INSERTADA_CON_WARNING;
      detalle = warningsPorFila.get(fila).join(' | ');
    } else {
      resultado = RESULTADO.INSERTADA;
    }

    return { ...filaAColumnas(filasCrudas, fila), resultado, detalle };
  });
}

// CWE-1236 / OWASP CSV injection: si el primer carácter no-espacio de la celda
// es uno de estos, Excel/LibreOffice/Sheets lo interpreta como fórmula al
// abrir el archivo. Se antepone un apóstrofe para forzar texto literal, antes
// del escaping RFC4180. Único choke point: todas las celdas de ambos reportes
// (filaAColumnas + resultado + detalle) pasan por acá vía generateReportCsv.
const FORMULA_TRIGGER_CHARS = new Set(['=', '+', '-', '@', '\t']);

function startsWithFormulaTrigger(str) {
  // Solo se recortan espacios (no tabs): un tab líder debe seguir siendo el
  // "primer carácter" que dispara el guard, no desaparecer como con
  // String.prototype.trim() (que sí colapsa tabs).
  const firstChar = str.replace(/^ +/, '').charAt(0);
  return FORMULA_TRIGGER_CHARS.has(firstChar);
}

function csvEscape(value) {
  const str = value == null ? '' : String(value);
  const guarded = startsWithFormulaTrigger(str) ? `'${str}` : str;
  if (/[;"\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

/** Serializa filas de reporte a texto CSV (';' como delimitador, sin BOM). */
export function generateReportCsv(rows) {
  const header = REPORT_COLUMNS.join(CSV_DELIMITER);
  const lines = rows.map((row) => REPORT_COLUMNS.map((col) => csvEscape(row[col])).join(CSV_DELIMITER));
  return [header, ...lines].join('\r\n');
}

function slugify(value) {
  const slug = String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'clinica';
}

/** `reporte-importacion-<clinica>-<AAAA-MM-DD>.csv`, fecha local (bugs #12/#36). */
export function buildReportFileName({ clinicName, date }) {
  return `reporte-importacion-${slugify(clinicName)}-${formatDateLocal(date)}.csv`;
}

/** Dispara la descarga del CSV vía Blob + URL.createObjectURL, revocando el URL después. */
export function downloadCsvReport(csvBody, fileName) {
  const BOM = '﻿';
  const blob = new Blob([BOM + csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
