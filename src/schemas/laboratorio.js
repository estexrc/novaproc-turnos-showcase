/**
 * Schemas Zod de Órdenes de Laboratorio (F-LAB-ORDERS.3).
 *
 * Cubren la escritura de `lab_orders`/`lab_order_items` vía la RPC transaccional
 * `crear_orden_lab` (capa de datos de F-LAB-ORDERS.1). Contrato de `p_items`
 * tomado literal de la migración `20260707150000_FLABORDERS1_*.sql`: cada ítem
 * trae `catalog_id` (ítem del catálogo) O `nombre_libre` (fallback de texto
 * libre, nunca bloquear la carga si el catálogo está vacío/incompleto) — nunca
 * ambos, nunca ninguno.
 *
 * `patient_id` NO forma parte de estos schemas: llega ya resuelto por props
 * (mismo criterio que `clinicId` en otros servicios), no es un campo de
 * formulario que el usuario tipee.
 *
 * El proyecto no define alias de imports: los consumidores importan por ruta
 * relativa, p. ej.: import { labOrderCreateSchema } from '../schemas/laboratorio.js';
 */
import { z } from 'zod';
import { uuid, fechaISO } from './primitives.js';

/**
 * Un ítem de la orden: catálogo O texto libre, nunca ambos ni ninguno (D-lab,
 * §4.1 del diseño: `nombre_libre` solo cuando `catalog_id IS NULL`).
 */
export const labOrderItemInputSchema = z
  .object({
    catalog_id: uuid.optional(),
    nombre_libre: z.string().trim().min(1, 'Nombre del ítem requerido').optional(),
  })
  .refine((item) => Boolean(item.catalog_id) !== Boolean(item.nombre_libre), {
    message: 'Cada ítem debe tener catalog_id o nombre_libre (exactamente uno de los dos)',
  });

/**
 * Payload de creación de una orden → RPC `crear_orden_lab`. `doctor_id`
 * obligatorio solo para INTERNA (guard #3 de la RPC); `laboratorio_origen`
 * solo tiene sentido para EXTERNA pero no se restringe estructuralmente acá
 * (la UI no muestra el campo para INTERNA). El .transform() normaliza
 * ""/whitespace → null en `laboratorio_origen`, mismo patrón que el resto de
 * los schemas del proyecto.
 */
export const labOrderCreateSchema = z
  .object({
    origen_tipo: z.enum(['INTERNA', 'EXTERNA'], { message: 'Origen inválido' }),
    study_date: fechaISO,
    doctor_id: uuid.optional(),
    laboratorio_origen: z.string().trim().optional(),
    items: z.array(labOrderItemInputSchema).min(1, 'La orden debe incluir al menos un ítem'),
  })
  .refine((data) => data.origen_tipo !== 'INTERNA' || Boolean(data.doctor_id), {
    message: 'doctor_id es obligatorio para órdenes INTERNA',
    path: ['doctor_id'],
  })
  .transform((data) => ({
    ...data,
    laboratorio_origen: data.laboratorio_origen && data.laboratorio_origen.length > 0 ? data.laboratorio_origen : null,
    doctor_id: data.doctor_id ?? null,
  }));

/**
 * Un ítem de resultado → RPC `guardar_resultados_lab` (F-LAB-ORDERS.4). `valor`
 * acepta vacío ("sin resultado" hasta que el laboratorio lo informe) — el
 * contrato de la RPC no exige mínimo de longitud, solo la presencia de la
 * clave.
 */
export const labResultItemSchema = z.object({
  id: uuid,
  valor: z.string(),
});

/**
 * Payload de guardado de resultados → RPC `guardar_resultados_lab` (contrato
 * literal de la migración `20260707150000_FLABORDERS1_*.sql`). `completada_el`
 * es obligatorio únicamente cuando `marcar_completa` es true (mismo guard que
 * la RPC); `laboratorio_origen` es opcional (solo tiene efecto en órdenes
 * EXTERNA, la RPC lo ignora en INTERNA).
 */
export const labResultsSaveSchema = z
  .object({
    items: z.array(labResultItemSchema).min(1, 'La orden debe incluir al menos un ítem'),
    marcar_completa: z.boolean(),
    completada_el: fechaISO.optional(),
    laboratorio_origen: z.string().trim().optional(),
  })
  .refine((data) => !data.marcar_completa || Boolean(data.completada_el), {
    message: 'completada_el es obligatorio para marcar la orden como completa',
    path: ['completada_el'],
  })
  .transform((data) => ({
    ...data,
    completada_el: data.completada_el ?? null,
    laboratorio_origen: data.laboratorio_origen && data.laboratorio_origen.length > 0 ? data.laboratorio_origen : null,
  }));
