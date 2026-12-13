/**
 * Schema Zod de mediciones antropométricas del vertical Nutrición (F-HCD-VERT.2b).
 *
 * Cubre la escritura de `nutrition_measurements` (capa de datos de F-HCD-VERT.2a).
 * Mismo patrón que `vitalsSchema` de `clinical.js` (P5.4): las columnas son
 * `numeric` en DB pero acá se valida FORMATO como string (dígitos con decimal
 * opcional, coma o punto), sin rangos clínicos min/max. `imc` NO va en este
 * schema — es GENERATED STORED en DB (peso_kg/talla_cm), nunca se inserta
 * manualmente.
 *
 * `peso_kg` y `talla_cm` son REQUERIDOS (mínimo para que la DB calcule `imc`,
 * ambas NOT NULL en la migración de .2a). El resto del set (masa muscular/grasa,
 * % grasa, circunferencias) es opcional, igual que el resto de los vitales
 * generales. `notas` es texto libre opcional.
 *
 * El .transform() normaliza ""/whitespace → null en los campos opcionales,
 * mismo patrón que clinical.js.
 *
 * El proyecto no define alias de imports: los consumidores importan por ruta
 * relativa, p. ej.: import { nutritionMeasurementSchema } from '../schemas/nutricion.js';
 */
import { z } from 'zod';

/** ""/whitespace-only → null; caso contrario, el valor trimeado. */
const blankToNull = (v) => {
  if (v == null) return null;
  const trimmed = String(v).trim();
  return trimmed === '' ? null : trimmed;
};

// Medida numérica opcional: vacío se tolera (se normaliza a null en el
// .transform()); solo se rechaza texto real que no sea un número. El mensaje
// describe el campo, nunca ecoa el valor (PHI).
const medidaOpcional = (label) =>
  z
    .string()
    .optional()
    .refine(
      (v) => !v || v.trim() === '' || /^\d+([.,]\d+)?$/.test(v.trim()),
      `${label} debe ser un número válido`,
    );

// Medida numérica requerida: no puede quedar vacía y debe tener formato numérico.
const medidaRequerida = (label) =>
  z
    .string()
    .trim()
    .min(1, `${label} requerido`)
    .refine((v) => /^\d+([.,]\d+)?$/.test(v), `${label} debe ser un número válido`);

/**
 * Medición antropométrica → `nutrition_measurements`. `peso_kg`/`talla_cm`
 * requeridos; el resto opcional. `imc` no se incluye (lo calcula la DB).
 */
export const nutritionMeasurementSchema = z
  .object({
    peso_kg: medidaRequerida('Peso'),
    talla_cm: medidaRequerida('Talla'),
    masa_muscular_kg: medidaOpcional('Masa muscular'),
    masa_grasa_kg: medidaOpcional('Masa grasa'),
    grasa_corporal_pct: medidaOpcional('Porcentaje de grasa corporal'),
    circ_cintura_cm: medidaOpcional('Circunferencia de cintura'),
    circ_cadera_cm: medidaOpcional('Circunferencia de cadera'),
    circ_brazo_cm: medidaOpcional('Circunferencia de brazo'),
    notas: z.string().optional(),
  })
  .transform((data) => ({
    peso_kg: data.peso_kg,
    talla_cm: data.talla_cm,
    masa_muscular_kg: blankToNull(data.masa_muscular_kg),
    masa_grasa_kg: blankToNull(data.masa_grasa_kg),
    grasa_corporal_pct: blankToNull(data.grasa_corporal_pct),
    circ_cintura_cm: blankToNull(data.circ_cintura_cm),
    circ_cadera_cm: blankToNull(data.circ_cadera_cm),
    circ_brazo_cm: blankToNull(data.circ_brazo_cm),
    notas: blankToNull(data.notas),
  }));
