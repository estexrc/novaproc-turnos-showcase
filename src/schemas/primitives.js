/**
 * Primitivas de validación Zod compartidas (F-REMEDIATION P5.1).
 *
 * Bloques de validación reutilizables que consumirán los schemas de entidad
 * de las sub-tarjetas P5.3+ (patient, clinical, appointment, etc.). Centralizan
 * reglas hoy duplicadas inline en varias pantallas (regex de email 4×, DNI,
 * password, nombre). Esta sub-tarjeta NO migra ninguna pantalla: solo crea la
 * fundación.
 *
 * Decisiones de convención tomadas en P5.1 (aplicar literal):
 *  - password: mínimo 8 caracteres.
 *  - dni: exactamente 7 u 8 dígitos (^\d{7,8}$).
 *  - email: mismo regex ya usado 4× en la app (^[^\s@]+@[^\s@]+\.[^\s@]+$).
 */
import { z } from 'zod';

// Regex de email compartido — idéntico al usado inline en
// Usuarios.jsx, Profesionales.jsx, Pacientes.jsx y Auth.jsx.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const email = z
  .string()
  .refine((v) => EMAIL_REGEX.test(v), 'Correo electrónico inválido');

export const dni = z
  .string()
  .regex(/^\d{7,8}$/, 'DNI inválido (7 u 8 dígitos)');

export const password = z
  .string()
  .min(8, 'La contraseña debe tener mínimo 8 caracteres');

export const nombre = z
  .string()
  .min(2, 'Nombre requerido (mínimo 2 caracteres)');

// Opcional por ahora; sin formato estricto (se endurecerá en una sub-tarjeta futura).
export const phone = z.string().optional();

// ---------------------------------------------------------------------------
// Primitivas de dominio-turno (F-REMEDIATION P5.5).
// Bloques estructurales para los payloads de `appointments` (cita/bloqueo).
// SOLO validan forma; las reglas de negocio (fecha pasada, día laborable,
// overlap, anti-overbooking) viven en openAdd/DatePicker/derivación de slots
// y en triggers/RLS server-side — no se replican acá.
// ---------------------------------------------------------------------------

// Identificador UUID (doctor_id, patient_id, clinic_id). Formato genérico
// 8-4-4-4-12 hex, sin exigir version/variant nibble RFC4122: Postgres acepta
// cualquier hex en ese patrón como `uuid` y el seed de dev usa ids legibles
// (aaaa.../bbbb.../cccc...) que z.string().uuid() (estricto) rechazaba.
export const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Identificador inválido');

// Fecha en formato ISO corto YYYY-MM-DD (appointment_date). Valida calendario
// real (rechaza mes 13, 30 de febrero, etc.), no solo la forma de dígitos.
export const fechaISO = z.iso.date('Fecha inválida (YYYY-MM-DD)');

// Hora del día en formato HH:MM 24h (start_time). Coincide con el formato que
// producen generateSlotsFromRange/buildDayBlocks/TimePicker (siempre HH:MM).
export const horaHHMM = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (HH:MM)');

// Estado de un turno — enum idéntico al CHECK appointments_status_check de la DB
// (baseline_pre_f01). Mensaje describe el campo, nunca ecoa el valor (PHI).
export const appointmentStatus = z.enum(
  ['PENDIENTE', 'CONFIRMADO', 'CANCELADO', 'COMPLETADO', 'ATENDIDO', 'ASISTIÓ', 'FALTÓ', 'BLOCKED'],
  { message: 'Estado inválido' }
);

// ---------------------------------------------------------------------------
// Primitiva de fecha de nacimiento (F-REMEDIATION P5.7).
// ---------------------------------------------------------------------------

// Se apoya en `fechaISO` para la forma/calendario (vacío, no parseable, 30 de
// febrero, etc. ya quedan cubiertos por su propio mensaje) y agrega encima las
// reglas de negocio de nacimiento que ninguna primitiva cubría: no futura, no
// anterior a 1900. Antes vivía inline en Auth.jsx (fechaNacValida).
export const fechaNacimiento = fechaISO.refine((v) => {
  const fn = new Date(`${v}T00:00:00`);
  return !isNaN(fn.getTime()) && fn <= new Date() && fn.getFullYear() >= 1900;
}, 'Fecha de nacimiento inválida');
