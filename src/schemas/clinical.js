/**
 * Schemas Zod del dominio Clínico / HCD (F-REMEDIATION P5.4).
 *
 * Cubre las 3 escrituras de PHI de HistoriaClinica.jsx:
 *  - vitalsSchema        → tabla `consultations` (signos vitales de `vitalsForm`).
 *                          Aplica a las DOS escrituras que usan `vitalsForm`:
 *                          handleUpdateVitals Y handleGuardarConsulta.
 *  - medicationSchema    → tabla `medications` (`medicationForm`).
 *  - backgroundsSchema   → tabla `patient_backgrounds` (`antecedentes`).
 *
 * Decisiones (de P5.4, ver INFORME PASO 1):
 *  - Signos vitales: las columnas son `text`. Se valida FORMATO como string, SIN
 *    rangos min/max clínicos. Numéricos (altura/peso/FC/temp/sat) = solo dígitos
 *    con decimal opcional (coma o punto). Presión = patrón "sistólica/diastólica".
 *    Se preserva el tipo text; el .transform() normaliza ""/whitespace → null
 *    (reemplaza el emptyToNull() que hoy aplican los handlers inline).
 *  - Medicación: name/dosage/frequency obligatorios con TRIM real (min(1) sobre el
 *    valor trimeado) — tapa el hueco donde hoy "   " pasa el required HTML.
 *  - Antecedentes: notas clínicas de texto libre → todos opcionales, validación de
 *    forma mínima. Objeto acotado a los campos conocidos: z.object() (sin .strict())
 *    DESCARTA las claves extra que el spread reenvía (created_at/clinic_id/
 *    patient_id/updated_at) en vez de reventar.
 *
 * PHI: los mensajes de error describen el campo, NUNCA ecoan el valor ingresado.
 *
 * El proyecto no define alias de imports: los consumidores importan por ruta
 * relativa, p. ej.: import { vitalsSchema } from '../schemas/clinical.js';
 *
 * No se consumen primitivas de ./primitives.js: los campos clínicos (vitales,
 * medicación, antecedentes) no comparten reglas con email/dni/password/nombre.
 */
import { z } from 'zod';

/** ""/whitespace-only → null; caso contrario, el valor trimeado. */
const blankToNull = (v) => {
  if (v == null) return null;
  const trimmed = String(v).trim();
  return trimmed === '' ? null : trimmed;
};

// Vital numérico "válido-si-viene": opcional, pero si trae contenido debe ser un
// número (dígitos con decimal opcional, coma o punto). Vacío ""/whitespace-only se
// tolera (se normaliza a null en el .transform()); solo se rechaza texto real que
// no sea un número. El mensaje describe el campo, no ecoa el valor (PHI).
const numericVital = (label) =>
  z
    .string()
    .optional()
    .refine(
      (v) => !v || v.trim() === '' || /^\d+([.,]\d+)?$/.test(v.trim()),
      `${label} debe ser un número válido`,
    );

/**
 * Signos vitales → `consultations`. Todos opcionales (un vital puede quedar
 * vacío). `bmi` NO se valida acá (es calculado en el handler). El .transform()
 * normaliza los 6 campos a null cuando vienen vacíos.
 */
export const vitalsSchema = z
  .object({
    altura: numericVital('Altura'),
    peso: numericVital('Peso'),
    presion: z
      .string()
      .optional()
      .refine(
        (v) => !v || v.trim() === '' || /^\d{2,3}\/\d{2,3}$/.test(v.trim()),
        'Presión arterial: formato esperado sistólica/diastólica (ej: 120/80)',
      ),
    frec_cardiaca: numericVital('Frecuencia cardíaca'),
    temperatura: numericVital('Temperatura'),
    saturacion_o2: numericVital('Saturación de oxígeno'),
  })
  .transform((data) => ({
    altura: blankToNull(data.altura),
    peso: blankToNull(data.peso),
    presion: blankToNull(data.presion),
    frec_cardiaca: blankToNull(data.frec_cardiaca),
    temperatura: blankToNull(data.temperatura),
    saturacion_o2: blankToNull(data.saturacion_o2),
  }));

/**
 * Medicación → `medications`. name/dosage/frequency obligatorios con trim real.
 * `route` (Select con default 'Oral') y `notes` opcionales. NO incluye status
 * (hardcoded 'ACTIVA'), start_date, patient_id ni clinic_id: los inyecta el
 * handler / el server. El .transform() normaliza `notes` "" → null.
 */
export const medicationSchema = z
  .object({
    medication_name: z.string().trim().min(1, 'Nombre de la medicación requerido'),
    dosage: z.string().trim().min(1, 'Dosis requerida'),
    frequency: z.string().trim().min(1, 'Frecuencia requerida'),
    route: z.string().optional(),
    notes: z.string().optional(),
  })
  .transform((data) => ({
    ...data,
    notes: blankToNull(data.notes),
  }));

// Campos de contenido conocidos de patient_backgrounds (texto libre).
export const BACKGROUND_FIELDS = [
  'personal_illnesses',
  'surgeries',
  'hospitalizations',
  'allergies',
  'family_history',
  'habits_smoking',
  'habits_alcohol',
  'habits_physical',
  'habits_diet',
  'chronic_meds',
];

/**
 * Antecedentes → `patient_backgrounds`. Todos opcionales (notas clínicas). El
 * objeto acotado (sin .strict()) descarta las claves extra del spread — el input
 * puede traer created_at/updated_at/clinic_id/patient_id y NO revienta. El
 * .transform() normaliza ""/whitespace → null en todos los campos declarados.
 */
export const backgroundsSchema = z
  .object({
    personal_illnesses: z.string().nullish(),
    surgeries: z.string().nullish(),
    hospitalizations: z.string().nullish(),
    allergies: z.string().nullish(),
    family_history: z.string().nullish(),
    habits_smoking: z.string().nullish(),
    habits_alcohol: z.string().nullish(),
    habits_physical: z.string().nullish(),
    habits_diet: z.string().nullish(),
    chronic_meds: z.string().nullish(),
  })
  .transform((data) => {
    const out = { ...data };
    for (const field of BACKGROUND_FIELDS) {
      out[field] = blankToNull(out[field]);
    }
    return out;
  });
