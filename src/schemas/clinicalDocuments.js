/**
 * Schemas Zod de Documentos Clínicos (F-HCD-DOCS.2).
 *
 * Catálogo de 5 tipos hardcodeado (no tabla de plantillas, D-catálogo). Cada
 * tipo tiene su propio schema de `form_data` — es el mismo objeto que se
 * persiste tal cual en `clinical_documents.form_data` (jsonb) y que
 * `generateClinicalDocumentPDF` (F3) vuelve a leer para armar el PDF.
 *
 * `clinical_documents.document_type` NO admite valores fuera de
 * `DOCUMENT_TYPES` (mismo enum que el CHECK de la migración
 * `20260721120000_FHCDDOCS1_*.sql`) — mantener ambos sincronizados si se
 * agrega un tipo nuevo.
 *
 * El proyecto no define alias de imports: los consumidores importan por ruta
 * relativa, p. ej.: import { FORM_SCHEMA_BY_TYPE } from '../schemas/clinicalDocuments.js';
 */
import { z } from 'zod';
import { fechaISO, horaHHMM } from './primitives.js';

export const DOCUMENT_TYPES = [
  'REPOSO',
  'APTITUD_FISICA',
  'CONSTANCIA_ATENCION',
  'INTERCONSULTA',
  'INFORME_MEDICO',
];

export const DOCUMENT_TYPE_LABELS = {
  REPOSO: 'Certificado de reposo y licencia laboral',
  APTITUD_FISICA: 'Certificado de aptitud física',
  CONSTANCIA_ATENCION: 'Constancia de atención',
  INTERCONSULTA: 'Solicitud de interconsulta / derivación',
  INFORME_MEDICO: 'Informe médico',
};

/** REPOSO — diagnóstico/motivo + días + rango de fechas + observaciones opcional. */
export const reposoFormSchema = z
  .object({
    diagnostico: z.string().trim().min(1, 'Diagnóstico/motivo requerido'),
    dias_reposo: z.coerce.number().int('Debe ser un número entero').positive('Debe ser mayor a 0'),
    fecha_desde: fechaISO,
    fecha_hasta: fechaISO,
    observaciones: z.string().trim().optional().nullable(),
  })
  .refine((data) => data.fecha_hasta >= data.fecha_desde, {
    message: 'La fecha hasta no puede ser anterior a la fecha desde',
    path: ['fecha_hasta'],
  })
  .transform((data) => ({ ...data, observaciones: data.observaciones || null }));

/** APTITUD_FISICA — actividad/destino + apto sí/no + salvedades + observaciones opcional. */
export const aptitudFisicaFormSchema = z
  .object({
    actividad_destino: z.string().trim().min(1, 'Actividad/destino requerido'),
    apto: z.boolean({ message: 'Indicá si está apto o no' }),
    salvedades: z.string().trim().optional().nullable(),
    observaciones: z.string().trim().optional().nullable(),
  })
  .transform((data) => ({
    ...data,
    salvedades: data.salvedades || null,
    observaciones: data.observaciones || null,
  }));

/** CONSTANCIA_ATENCION — fecha/hora de atención (precargadas, editables) + observaciones opcional. */
export const constanciaAtencionFormSchema = z
  .object({
    fecha_atencion: fechaISO,
    hora_atencion: horaHHMM,
    observaciones: z.string().trim().optional().nullable(),
  })
  .transform((data) => ({ ...data, observaciones: data.observaciones || null }));

/** INTERCONSULTA — especialidad destino + motivo + urgencia + resumen clínico breve. */
export const interconsultaFormSchema = z.object({
  especialidad_destino: z.string().trim().min(1, 'Especialidad destino requerida'),
  motivo: z.string().trim().min(1, 'Motivo requerido'),
  urgencia: z.enum(['NORMAL', 'PRIORITARIA'], { message: 'Urgencia inválida' }),
  resumen_clinico: z.string().trim().min(1, 'Resumen clínico requerido'),
});

/** INFORME_MEDICO — contenido de texto libre (opcionalmente precargado desde motivo/evolución). */
export const informeMedicoFormSchema = z.object({
  contenido: z.string().trim().min(1, 'El contenido del informe es requerido'),
});

/** Mapa tipo → schema de `form_data`, usado tanto por la UI (F4) como por el
 *  servicio (F2, defense in depth — mismo criterio que labOrderCreateSchema). */
export const FORM_SCHEMA_BY_TYPE = {
  REPOSO: reposoFormSchema,
  APTITUD_FISICA: aptitudFisicaFormSchema,
  CONSTANCIA_ATENCION: constanciaAtencionFormSchema,
  INTERCONSULTA: interconsultaFormSchema,
  INFORME_MEDICO: informeMedicoFormSchema,
};
