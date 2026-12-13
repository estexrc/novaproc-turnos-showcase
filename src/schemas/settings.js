/**
 * Schema Zod de Configuración de Negocio (F-REMEDIATION P5.6, AJ1 en Ajustes.jsx).
 *
 * Cubre `system_settings` (business_name, business_type, opening_time,
 * closing_time). Sin validación cross-field apertura < cierre — fuera de
 * scope de esta sub-tarjeta.
 */
import { z } from 'zod';
import { horaHHMM } from './primitives.js';

export const settingsSchema = z.object({
  business_name: z.string().min(2, 'Nombre comercial requerido'),
  business_type: z.string().min(2, 'Rubro requerido'),
  opening_time: horaHHMM,
  closing_time: horaHHMM,
});
