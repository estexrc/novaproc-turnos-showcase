/**
 * Pipeline de parsing + validación client-side de la importación masiva de
 * pacientes (F14.1). Runtime-agnóstico: recibe bytes crudos (ArrayBuffer o
 * Uint8Array) + el nombre del archivo, nunca un `File`/`Blob` del DOM — así
 * corre igual en el navegador (input file → `arrayBuffer()`) que en Node
 * (smoke script de `scripts/dev/`).
 *
 * No hace ningún llamado a Supabase ni resuelve `obra_social` contra el
 * catálogo — eso es server-side, F14.2 (D13). Esta capa solo valida forma.
 */
import Papa from 'papaparse';
import { CSV_HEADERS, validateHeaders } from './csvImportTemplate.js';
import { importPacienteRowSchema } from '../schemas/importPaciente.js';

/**
 * D18 (F14.5): residuo típico de edición en Excel — fila con las 9 columnas
 * del template vacías tras trim (exporta como ";;;;;;;;"). Se detecta ANTES
 * de la validación Zod.
 */
function esFilaEstructuralmenteVacia(remapped) {
  return CSV_HEADERS.every((h) => {
    const v = remapped[h];
    return v === undefined || v === null || String(v).trim() === '';
  });
}

/**
 * Decodifica bytes crudos a texto: UTF-8 estricto primero (con detección de
 * BOM, que `TextDecoder` remueve automáticamente en modo no-`ignoreBOM`); si
 * la secuencia no es UTF-8 válido, fallback a Windows-1252 (encoding default
 * de exports de CSV desde Excel Windows, ver AUDIT-F14-as-is.md §h).
 */
function decodeCsvBytes(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * Parsea y valida un CSV de importación de pacientes.
 *
 * @param {ArrayBuffer|Uint8Array} bytes - contenido crudo del archivo.
 * @param {string} [fileName] - nombre del archivo, solo para trazabilidad en el resumen.
 * @returns {{
 *   errorArchivo: string|null,
 *   filasValidas: Array<object>,
 *   errores: Array<{fila: number, campo: string|null, motivo: string}>,
 *   resumen: {archivo: string|null, total: number, validas: number, conError: number, duplicadasEnArchivo: number, filasVacias: number},
 *   filasCrudas: Map<number, object>,
 * }}
 */
export function parseCsvPacientes(bytes, fileName) {
  const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = decodeCsvBytes(buffer);

  const parsed = Papa.parse(text, {
    header: true,
    skipEmptyLines: true,
    delimitersToGuess: [';', ','],
  });

  const rawHeaders = parsed.meta?.fields ?? [];
  const { ok, missing, unknown, headerMap } = validateHeaders(rawHeaders);

  if (!ok) {
    const partes = [];
    if (missing.length) partes.push(`faltan columnas: ${missing.join(', ')}`);
    if (unknown.length) partes.push(`columnas desconocidas: ${unknown.join(', ')}`);
    return {
      errorArchivo: `El archivo no coincide con el template de importación (${partes.join('; ')})`,
      filasValidas: [],
      errores: [],
      resumen: {
        archivo: fileName ?? null,
        total: 0,
        validas: 0,
        conError: 0,
        duplicadasEnArchivo: 0,
        filasVacias: 0,
      },
      filasCrudas: new Map(),
    };
  }

  const dataRows = parsed.data;
  const errores = [];
  const validadas = [];
  // F14.4 (D-STOP resuelta): valores originales por fila, sin normalizar —
  // el reporte descargable necesita mostrar lo que la clínica tipeó, no el
  // dato transformado por el schema. Cubre el 100% de las filas parseadas
  // no vacías (válidas, con error de validación y duplicadas-en-archivo); no
  // participa de la validación ni del dedup. Las filas vacías (D18) no se
  // agregan acá — así el reporte descargable (F14.4) las excluye sin tener
  // que filtrarlas de nuevo.
  const filasCrudas = new Map();
  let filasVacias = 0;

  dataRows.forEach((rawRow, index) => {
    const fila = index + 1;
    const remapped = {};
    for (const [rawHeader, canonical] of headerMap) {
      remapped[canonical] = rawRow[rawHeader];
    }

    // D18 (F14.5): fila vacía ignorada — no genera error, no entra a
    // filasCrudas/filasValidas, no cuenta en total/válidas. `fila` sigue
    // siendo `index + 1` para todas las demás filas: no se renumera nada.
    if (esFilaEstructuralmenteVacia(remapped)) {
      filasVacias += 1;
      return;
    }

    filasCrudas.set(fila, remapped);

    const result = importPacienteRowSchema.safeParse(remapped);
    if (!result.success) {
      for (const issue of result.error.issues) {
        errores.push({
          fila,
          campo: issue.path[0] ?? null,
          motivo: issue.message,
        });
      }
      return;
    }
    validadas.push({ fila, payload: result.data });
  });

  const totalNoVacias = dataRows.length - filasVacias;
  const conError = totalNoVacias - validadas.length;

  // Dedup intra-archivo por dni normalizado (D3): la primera aparición queda,
  // las siguientes se marcan como duplicado-en-archivo y pasan a `errores`.
  const primeraFilaPorDni = new Map();
  const filasValidas = [];
  let duplicadasEnArchivo = 0;

  for (const { fila, payload } of validadas) {
    const filaPrevia = primeraFilaPorDni.get(payload.dni);
    if (filaPrevia) {
      duplicadasEnArchivo += 1;
      errores.push({
        fila,
        campo: 'dni',
        motivo: `DNI duplicado dentro del archivo (ya presente en la fila ${filaPrevia})`,
      });
      continue;
    }
    primeraFilaPorDni.set(payload.dni, fila);
    filasValidas.push({ fila, ...payload });
  }

  return {
    errorArchivo: null,
    filasValidas,
    errores,
    resumen: {
      archivo: fileName ?? null,
      total: totalNoVacias,
      validas: filasValidas.length,
      conError,
      duplicadasEnArchivo,
      filasVacias,
    },
    filasCrudas,
  };
}
