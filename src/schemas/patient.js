/**
 * Schema Zod compartido de la Entidad Paciente (F-REMEDIATION P5.3).
 *
 * Un único shape para las 3 pantallas que escriben un paciente:
 *  - PAC3 (alta, Pacientes.jsx) y PAC6 (edición staff, Pacientes.jsx) → patientSchema
 *  - PA12 (edición self-service, DashboardPaciente.jsx)               → patientSelfSchema
 *
 * El shape cubre columnas de `profiles` (full_name, dni, email, phone, address,
 * birth_date, biological_sex, gender, health_insurance_id) y de `patients`
 * (obra_social, plan_obra_social, numero_afiliado, ocupacion, emergency_contact,
 * nhc). El reparto entre tablas lo sigue haciendo cada pantalla en su write; este
 * schema solo valida forma + normaliza.
 *
 * Decisiones (de P5.3, ver INFORME PASO 1):
 *  - Cobertura: "sin cobertura" ≡ health_insurance_id vacío/nulo (no hay id
 *    centinela). Cuando hay cobertura REAL (health_insurance_id truthy), Plan y
 *    Nº Afiliado pasan a ser obligatorios (regla condicional vía superRefine).
 *  - Email opción B "válido-si-viene": opcional en presencia, pero si trae
 *    contenido debe ser un email válido.
 *  - Normalización: un .transform() convierte ""/whitespace → null en los campos
 *    de texto opcionales ANTES del write, tapando el hueco donde hoy los "" caían
 *    como cadena vacía. El transform corre DESPUÉS del superRefine (por el orden
 *    de encadenamiento .superRefine().transform()), así la regla condicional ve
 *    el valor original.
 *  - La variante self (PA12) se deriva con .pick() sobre el OBJETO base
 *    (pre-transform): .pick() no existe sobre un ZodEffects (post-transform), así
 *    que se pican los campos del shape crudo y se re-aplican superRefine+transform.
 */
import { z } from 'zod';
import { dni, nombre } from './primitives.js';

// Mismo regex de email compartido (idéntico al de primitives.js / la app).
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Email "válido-si-viene": opcional, pero si trae contenido debe ser válido.
const emailOptional = z
  .string()
  .optional()
  .refine((v) => !v || EMAIL_REGEX.test(v), 'Correo electrónico inválido');

// La primitiva `phone` es optional; acá exigimos presencia.
const phoneRequired = z.string().min(1, 'Teléfono requerido');

// Campos de texto opcionales que deben normalizarse ""/whitespace → null antes
// del write. `health_insurance_id` incluido: "" (sin cobertura) → null (FK nula).
const NULLABLE_TEXT_FIELDS = [
  'obra_social',
  'plan_obra_social',
  'numero_afiliado',
  'emergency_contact',
  'nhc',
  'ocupacion',
  'gender',
  'address',
  'health_insurance_id',
];

/** ""/whitespace-only → null en los campos presentes de NULLABLE_TEXT_FIELDS. */
const normalizeEmptyToNull = (data) => {
  const out = { ...data };
  for (const field of NULLABLE_TEXT_FIELDS) {
    if (field in out) {
      const v = out[field];
      if (v == null || (typeof v === 'string' && v.trim() === '')) {
        out[field] = null;
      }
    }
  }
  return out;
};

/**
 * Regla condicional de cobertura: si health_insurance_id es truthy (cobertura
 * real, no "" ni null), Plan y Nº Afiliado son obligatorios. Corre sobre el valor
 * PRE-transform (encadenado antes del .transform()).
 */
const coberturaRefine = (data, ctx) => {
  const hasCoverage = !!data.health_insurance_id; // "" y null/undefined son falsy
  if (!hasCoverage) return;
  if (!data.plan_obra_social || String(data.plan_obra_social).trim() === '') {
    ctx.addIssue({ code: 'custom', path: ['plan_obra_social'], message: 'Plan requerido con cobertura' });
  }
  if (!data.numero_afiliado || String(data.numero_afiliado).trim() === '') {
    ctx.addIssue({ code: 'custom', path: ['numero_afiliado'], message: 'Nº de afiliado requerido con cobertura' });
  }
};

// Objeto base (pre-transform). Se mantiene separado para poder .pick() la variante
// self antes de aplicarle superRefine + transform.
const patientObject = z.object({
  // Obligatorios
  full_name: nombre,
  dni: dni,
  phone: phoneRequired,
  birth_date: z.string().min(1, 'Fecha de nacimiento requerida'),
  address: z.string().min(1, 'Dirección requerida'),
  biological_sex: z.string().min(1, 'Sexo biológico requerido'),
  emergency_contact: z.string().min(1, 'Contacto de emergencia requerido'),
  // Email: válido-si-viene (no exige presencia)
  email: emailOptional,
  // Opcionales
  gender: z.string().optional(),
  ocupacion: z.string().optional(),
  // Cobertura
  health_insurance_id: z.string().optional(),
  obra_social: z.string().optional(),
  plan_obra_social: z.string().optional(),
  numero_afiliado: z.string().optional(),
  nhc: z.string().optional(),
});

// Base para PAC3 (alta) y PAC6 (edición staff): objeto → regla condicional →
// normalización. El orden garantiza que coberturaRefine vea los valores originales.
export const patientSchema = patientObject
  .superRefine(coberturaRefine)
  .transform(normalizeEmptyToNull);

// Variante self-service PA12: solo los campos que el paciente ve/edita. Se pican
// del OBJETO base (pre-transform) y se re-aplican la misma regla condicional y la
// misma normalización.
export const patientSelfSchema = patientObject
  .pick({
    full_name: true,
    dni: true,
    birth_date: true,
    biological_sex: true,
    phone: true,
    email: true,
    health_insurance_id: true,
    plan_obra_social: true,
    numero_afiliado: true,
    obra_social: true,
  })
  .superRefine(coberturaRefine)
  .transform(normalizeEmptyToNull);
