/**
 * Schema Zod de la importación masiva de pacientes por CSV (F14.1, D9-D13).
 *
 * Deliberadamente separado de `src/schemas/patient.js` (`patientSchema`): el
 * alta manual exige `phone`/`address`/`biological_sex`/`emergency_contact`,
 * que el CSV no pide (Hallazgo H3, AUDIT-F14-as-is.md §c). Este schema valida
 * una fila cruda del CSV (ya remapeada a nombres canónicos por
 * `csvImportTemplate.js`) y produce el payload que F14.2 va a insertar.
 *
 * Reglas (D9-D13):
 *  - Obligatorios: dni, nombre, apellido, fecha_nacimiento.
 *  - email obligatorio salvo `sin_portal = S` (D9). Si además de la marca
 *    viene un email, se guarda igual — la marca solo relaja la obligatoriedad,
 *    no borra el dato.
 *  - dni: se normaliza a solo dígitos (sin puntos ni espacios) antes de
 *    validar 7-8 dígitos — mismo formato que `src/schemas/primitives.js`
 *    (`dni`), para que la dedup por string de F14.2 compare contra lo que la
 *    DB ya guarda.
 *  - fecha_nacimiento: acepta DD/MM/AAAA (formato del template) o AAAA-MM-DD;
 *    valida fecha real de calendario (rechaza 30/02, mes 13, etc.). La salida
 *    SIEMPRE es AAAA-MM-DD construida por manipulación de string/enteros —
 *    nunca `new Date(...).toISOString()` ni ningún camino que dependa de
 *    timezone (bugs #12/#36 de CLAUDE.md/db-schema-md.md). Rango (D19, F14.5):
 *    no puede ser futura (comparada como string AAAA-MM-DD contra la fecha
 *    local de hoy, vía `formatDateLocal` — mismo criterio anti-bug #12/#36) ni
 *    anterior a 1900-01-01.
 *  - sin_portal: "S"/"N" case-insensitive; vacío → N; cualquier otro valor →
 *    error de fila.
 *  - telefono/obra_social/numero_afiliado: texto libre opcional, trim,
 *    "" → null (patrón `emptyToNull`, mismo criterio que
 *    `normalizeEmptyToNull` de patient.js).
 *  - obra_social viaja como texto libre: el match contra el catálogo
 *    (`health_insurance_id`) es server-side, F14.2 (D13) — este schema no lee
 *    `health_insurances`.
 */
import { z } from 'zod';
import { formatDateLocal } from '../lib/utils.js';

// Mismo regex de email que primitives.js / patient.js.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// D19 (F14.5): piso de fecha_nacimiento. Comparación como string AAAA-MM-DD
// (zero-padded → orden lexicográfico = orden cronológico), consistente con
// el resto del módulo: nada de objetos `Date` para la lógica de negocio.
const FECHA_NACIMIENTO_MINIMA = '1900-01-01';

const DIAS_POR_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function esBisiesto(anio) {
  return (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
}

function diasEnMes(anio, mes) {
  if (mes === 2 && esBisiesto(anio)) return 29;
  return DIAS_POR_MES[mes - 1];
}

/**
 * Parsea DD/MM/AAAA o AAAA-MM-DD a un string AAAA-MM-DD, validando que sea
 * una fecha de calendario real. Devuelve `null` si el formato o la fecha son
 * inválidos. Puramente por manipulación de string/enteros — no usa `Date`.
 */
export function parseFechaNacimientoImport(raw) {
  const v = String(raw ?? '').trim();

  let anio;
  let mes;
  let dia;

  const isoMatch = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const arMatch = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);

  if (isoMatch) {
    anio = Number(isoMatch[1]);
    mes = Number(isoMatch[2]);
    dia = Number(isoMatch[3]);
  } else if (arMatch) {
    dia = Number(arMatch[1]);
    mes = Number(arMatch[2]);
    anio = Number(arMatch[3]);
  } else {
    return null;
  }

  if (mes < 1 || mes > 12) return null;
  if (dia < 1 || dia > diasEnMes(anio, mes)) return null;

  const anioStr = String(anio).padStart(4, '0');
  const mesStr = String(mes).padStart(2, '0');
  const diaStr = String(dia).padStart(2, '0');
  return `${anioStr}-${mesStr}-${diaStr}`;
}

/** "" / solo dígitos-no-numéricos → dígitos únicamente (mismo criterio que `dni` de primitives.js). */
function normalizarDni(raw) {
  return String(raw ?? '').replace(/\D/g, '');
}

/** Texto libre opcional: trim, "" → null. */
const textoOpcionalNulo = () =>
  z
    .string()
    .optional()
    .transform((v) => {
      const t = (v ?? '').trim();
      return t === '' ? null : t;
    });

const requeridoTrim = (mensaje) =>
  z
    .string()
    .optional()
    .transform((v) => (v ?? '').trim())
    .refine((v) => v.length > 0, mensaje);

const dniImport = z.preprocess(normalizarDni, z.string().regex(/^\d{7,8}$/, 'DNI inválido (7 u 8 dígitos)'));

const fechaNacimientoImport = z.string().transform((v, ctx) => {
  const parsed = parseFechaNacimientoImport(v);
  if (!parsed) {
    ctx.addIssue({
      code: 'custom',
      message: 'Fecha de nacimiento inválida (use DD/MM/AAAA o AAAA-MM-DD)',
    });
    return z.NEVER;
  }

  // D19: sin toISOString ni comparación de objetos Date — "hoy" sale de
  // getters locales (formatDateLocal) y se compara como string AAAA-MM-DD.
  if (parsed > formatDateLocal(new Date())) {
    ctx.addIssue({
      code: 'custom',
      message: 'Fecha de nacimiento no puede ser una fecha futura',
    });
    return z.NEVER;
  }
  if (parsed < FECHA_NACIMIENTO_MINIMA) {
    ctx.addIssue({
      code: 'custom',
      message: 'Fecha de nacimiento no puede ser anterior a 1900',
    });
    return z.NEVER;
  }

  return parsed;
});

const sinPortalImport = z
  .string()
  .optional()
  .transform((v, ctx) => {
    const raw = (v ?? '').trim();
    if (raw === '') return false;
    const upper = raw.toUpperCase();
    if (upper === 'S') return true;
    if (upper === 'N') return false;
    ctx.addIssue({ code: 'custom', message: 'sin_portal inválido (use S o N)' });
    return z.NEVER;
  });

const emailImport = z
  .string()
  .optional()
  .refine((v) => !v || EMAIL_REGEX.test(v.trim()), 'Correo electrónico inválido');

const importPacienteObject = z.object({
  dni: dniImport,
  nombre: requeridoTrim('Nombre requerido'),
  apellido: requeridoTrim('Apellido requerido'),
  fecha_nacimiento: fechaNacimientoImport,
  email: emailImport,
  sin_portal: sinPortalImport,
  telefono: textoOpcionalNulo(),
  obra_social: textoOpcionalNulo(),
  numero_afiliado: textoOpcionalNulo(),
});

/** email obligatorio salvo sin_portal = S (D9). */
function emailRequeridoRefine(data, ctx) {
  const emailTrimmed = (data.email ?? '').trim();
  if (!data.sin_portal && emailTrimmed === '') {
    ctx.addIssue({
      code: 'custom',
      path: ['email'],
      message: 'Email requerido (o marcar sin_portal = S)',
    });
  }
}

/**
 * Schema de una fila del CSV de importación. Valida + normaliza + arma el
 * payload de F14.2: `full_name` sale de concatenar nombre + apellido con un
 * espacio (D12) — no existe columna `apellido` separada en el modelo (H2 del
 * audit), así que nombre/apellido no viajan sueltos en la salida.
 */
export const importPacienteRowSchema = importPacienteObject
  .superRefine(emailRequeridoRefine)
  .transform((data) => {
    const emailTrimmed = (data.email ?? '').trim();
    return {
      dni: data.dni,
      full_name: `${data.nombre} ${data.apellido}`,
      fecha_nacimiento: data.fecha_nacimiento,
      email: emailTrimmed === '' ? null : emailTrimmed,
      sin_portal: data.sin_portal,
      telefono: data.telefono,
      obra_social: data.obra_social,
      numero_afiliado: data.numero_afiliado,
    };
  });
