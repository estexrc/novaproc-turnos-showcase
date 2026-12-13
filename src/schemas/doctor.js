/**
 * Schemas Zod de la Entidad Médico / Ficha profesional (F-REMEDIATION P5.6).
 *
 * Consolida 3 shapes hoy duplicados/divergentes entre Profesionales.jsx (alta y
 * edición admin/owner) y Ajustes.jsx (self-edit del propio médico/owner):
 *  - doctorSchema      → PR2 (alta, Profesionales.jsx). Identidad + matrícula
 *    obligatoria (gating de la verificación SISA/REFEPS).
 *  - doctorEditSchema  → PR3 (edición admin/owner, Profesionales.jsx). Sin
 *    identidad (no full_name/email/password); agrega dni/phone de `profiles`
 *    que PR3 sí edita. Matrícula OPCIONAL: no hay gating SISA en edición.
 *  - doctorFichaSchema → AJ3 (self-edit, Ajustes.jsx "Ficha Médica
 *    Profesional"). Variante de doctorEditSchema sin dni/phone — esa pantalla
 *    no los edita (viven en PR3).
 *
 * Decisión deliberada (P5.6): la obligatoriedad de matricula_emisor/provincia/
 * estado difiere entre alta y edición. Alta la exige porque gatea la
 * verificación SISA; edición la deja opcional. Por eso el núcleo
 * (doctorProfileSchema) las define opcionales y solo doctorSchema (alta) las
 * sobre-escribe a obligatorias — no al revés.
 */
import { z } from 'zod';
import { email, dni, nombre, password, phone } from './primitives.js';
import { ESPECIALIDADES } from '../lib/constants.js';

// Matrícula (MN/MP + 4-6 dígitos). Antes solo aplicada en Ajustes.jsx (AJ3);
// P5.6 la unifica también en alta (PR2, que hoy solo exigía min(1) laxo) y en
// edición (PR3, que hoy no validaba en absoluto).
export const licenseNumber = z
  .string()
  .regex(/^M\.?[NP]\.?\s*\d{4,6}$/i, 'Formato esperado: MN o MP seguido de 4-6 dígitos (ej: MP 12345)');

// F-AGENDA-CONTROL D1: anticipación máxima de reserva (días), por médico.
// El input es un <Input type="number"> controlado por string (molde
// dias_reposo, src/components/hcd/core/Documentos.jsx) — '' es "sin tocar
// el campo", no "0 días". z.preprocess normaliza '' (y undefined) a null
// ANTES de llegar a z.coerce.number(), porque Number('') es 0, no null; con
// null ya resuelto, .nullable() lo deja pasar sin intentar coercionarlo.
export const reservationMaxDays = z.preprocess(
  (val) => (val === '' || val === undefined ? null : val),
  z.coerce.number()
    .int('Debe ser un número entero')
    .min(0, 'Debe ser 0 o mayor')
    .nullable()
).optional();

// Núcleo de ficha profesional (sin identidad). Matrícula opcional por defecto
// — doctorSchema (alta) la vuelve obligatoria explícitamente.
export const doctorProfileSchema = z.object({
  specialty: z.enum(ESPECIALIDADES, { message: 'Seleccioná una especialidad de la lista' }),
  license_number: licenseNumber,
  matricula_emisor: z.string().optional().nullable(),
  matricula_provincia: z.string().optional().nullable(),
  matricula_estado: z.enum(['HABILITADA', 'DESHABILITADA']).optional(),
  bio: z.string().max(500, 'Máximo 500 caracteres').optional().nullable(),
  reservation_max_days: reservationMaxDays,
});

// ALTA (PR2, Profesionales.jsx). Identidad + matrícula obligatoria (gating SISA).
export const doctorSchema = doctorProfileSchema.extend({
  full_name: nombre,
  email,
  dni,
  password,
  matricula_emisor: z.string().min(3, 'Emisor requerido (mínimo 3 caracteres)'),
  matricula_provincia: z.string().min(1, 'Provincia requerida'),
  matricula_estado: z.enum(['HABILITADA', 'DESHABILITADA'], { message: 'Estado de matrícula requerido' }),
});

// EDICIÓN admin/owner (PR3, Profesionales.jsx). Sin identidad; matrícula
// hereda el núcleo (opcional). Agrega dni/phone de `profiles` que PR3 edita.
export const doctorEditSchema = doctorProfileSchema.extend({
  dni,
  phone,
});

// Self-edit (AJ3, Ajustes.jsx). Mismo núcleo que doctorEditSchema pero sin
// dni/phone — el form de esa pantalla (doctorInfo) no los maneja.
export const doctorFichaSchema = doctorEditSchema.pick({
  specialty: true,
  license_number: true,
  bio: true,
  matricula_emisor: true,
  matricula_provincia: true,
  matricula_estado: true,
  reservation_max_days: true,
});

// F-COBERTURAS.1 — checklist de coberturas aceptadas por el médico (.2,
// Profesionales.jsx/Ajustes.jsx). audit riesgo 7: a diferencia de la
// primitiva `uuid` de primitives.js (regex laxo, necesario porque el seed
// usa ids legibles tipo aaaa.../bbbb... que z.string().uuid() estricto
// rechaza), acá SÍ se usa `.uuid()` estricto: estos ids solo pueden salir
// de <option value={o.id}> sobre health_insurances (uuids reales de
// gen_random_uuid()), nunca de fixtures human-readable.
export const doctorHealthInsurancesSchema = z.object({
  health_insurance_ids: z.array(z.string().uuid()).default([]),
});
