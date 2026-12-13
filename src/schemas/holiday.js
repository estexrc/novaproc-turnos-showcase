/**
 * Schema Zod de la Entidad Feriado / Día no laborable (F-AGENDA-CONTROL
 * D4-D6, Ajustes.jsx "Días no laborables").
 *
 * Cubre forma de `clinic_holidays` (clinic_id, holiday_date, reason) — solo
 * forma, no negocio. La regla de fecha pasada la aplica el DatePicker
 * (blockPast) en la UI, no acá (misma convención que appointment.js: reglas
 * de negocio de fecha fuera de Zod, ver AUDIT-T-CONVENTION-ZOD §5).
 */
import { z } from 'zod';
import { uuid, fechaISO } from './primitives.js';

export const clinicHolidaySchema = z.object({
  clinic_id: uuid,
  holiday_date: fechaISO,
  reason: z.string().trim().min(1, 'Motivo requerido').max(200, 'Máximo 200 caracteres'),
});
