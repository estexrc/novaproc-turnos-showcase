/**
 * Schemas de validación ESTRUCTURAL de turnos (F-REMEDIATION P5.5).
 *
 * Cubren las escrituras de `appointments` desde Reserva/Turnos/Calendario:
 * cita real, atención espontánea, bloqueo individual/rango y reprogramación.
 *
 * ÁMBITO: solo forma / "campos completos". Las reglas de NEGOCIO (fecha pasada,
 * día laborable, disponibilidad de slots, overlap, anti-overbooking) NO viven
 * acá — quedan en openAdd/DatePicker/derivación de slots (cliente) y en los
 * triggers/RLS/índice único server-side. Ver AUDIT-T-CONVENTION-ZOD §5.
 *
 * PHI: los mensajes describen el campo, nunca ecoan el valor.
 */
import { z } from 'zod';
import { uuid, fechaISO, horaHHMM, appointmentStatus } from './primitives.js';

// Núcleo común a cita y bloqueo: presencia + forma de los campos compartidos.
// duration_minutes (F-TURNO-DUR FTD.3): solo forma (entero positivo) — la regla de
// negocio "múltiplo del slot_duration del bloque + entra sin desbordar" vive en el
// componente (necesita datos de `schedules`). rescheduleSchema también la valida
// (FLOC.5, ver más abajo): D15 sigue vigente — el valor que viaja en la reprogramación
// es el original preservado, nunca se re-deriva contra `schedules` acá.
// location_id (F-LOCATIONS FLOC.4): opcional/nullable — bloqueos (D2) y agenda
// legacy sin lugar asignado no lo mandan. Cuando viaja, reusa la primitiva
// genérica `uuid` (no `.uuid()` estricto, mismo motivo que el resto del archivo).
export const appointmentBaseSchema = z.object({
  doctor_id: uuid,
  clinic_id: uuid,
  appointment_date: fechaISO,
  start_time: horaHHMM,
  status: appointmentStatus,
  duration_minutes: z.number().int().positive('Duración inválida'),
  location_id: uuid.optional().nullable(),
});

// Campos UUID de un payload de `appointments` a sanear ("" → null) antes del
// write vía `sanitizeUuidFields` (src/lib/utils.js) — fuente única, antes
// triplicada literal en Turnos.jsx/Calendario.jsx/Reservar.jsx (D3.1 del audit).
export const UUID_FIELDS_APPOINTMENT = ['patient_id', 'doctor_id', 'location_id'];

// Cita real (paciente asignado). Cubre PA20 (nueva reserva), TU4 (wizard) y CA5.
// status queda como enum (no literal): 'CONFIRMADO' es el habitual, pero no se
// fuerza para no romper otros estados legítimos.
export const citaSchema = appointmentBaseSchema.extend({
  patient_id: uuid,
});

// Atención espontánea (TU5): cita + campos de walk-in/sobreturno.
export const citaEspontaneaSchema = citaSchema.extend({
  tipo: z.string(),
  es_sobreturno: z.boolean(),
  prioridad_orden: z.number(),
});

// Bloqueo de agenda (CA6 individual y cada bloque de CA7): SIN patient_id,
// con motivo opcional y price. status será 'BLOCKED'.
export const bloqueoSchema = appointmentBaseSchema.extend({
  cancellation_reason: z.string().optional(),
  price: z.number(),
});

// Reprogramación (PA20 rama reschedule): UPDATE parcial, solo campos mutables.
// F-LOCATIONS FLOC.5 (D6): suma duration_minutes y location_id — antes
// duration_minutes viajaba en el payload del UPDATE (Reservar.jsx) sin estar
// declarado acá (D3.1.8, precedente vivo); este pick cierra ese hueco en vez de
// repetirlo para location_id. location_id se hereda del slot nuevo elegido.
export const rescheduleSchema = citaSchema.pick({
  appointment_date: true,
  start_time: true,
  status: true,
  duration_minutes: true,
  location_id: true,
});

// Input del formulario de bloqueo por rango (CA7) — NO es el payload de
// appointments: valida los campos del form antes de que el negocio derive los
// bloques concretos (cada uno se valida luego con bloqueoSchema).
export const rangeBlockFormSchema = z.object({
  doctor_id: uuid,
  startDate: fechaISO,
  endDate: fechaISO,
  startTime: horaHHMM,
  endTime: horaHHMM,
  days: z.array(z.string()).nonempty('Seleccioná al menos un día'),
  reason: z.string().optional(),
});
