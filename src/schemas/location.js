/**
 * Schema Zod de la Entidad Lugar de Atención (FLOC.2, Ajustes.jsx "Lugares
 * de Atención").
 *
 * Cubre forma de `locations` (clinic_id, name, address, is_active) — solo
 * forma, no negocio. `clinic_id` reusa la primitiva genérica `uuid` (no
 * `.uuid()` estricto) por el mismo motivo que el resto de la app: los
 * fixtures de seed usan ids legibles que el validador estricto rechaza.
 */
import { z } from 'zod';
import { uuid } from './primitives.js';

export const locationSchema = z.object({
  clinic_id: uuid,
  name: z.string().trim().min(1, 'Nombre requerido').max(120, 'Máximo 120 caracteres'),
  address: z.string().trim().optional().nullable(),
  is_active: z.boolean().default(true),
});

// Edición ("Editar" en Ajustes.jsx): solo nombre y dirección — clinic_id no
// se edita y is_active tiene su propio toggle (Desactivar/Reactivar).
export const locationUpdateSchema = locationSchema.pick({
  name: true,
  address: true,
});
