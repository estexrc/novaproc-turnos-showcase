/**
 * Barrel de schemas de validación (F-REMEDIATION P5.1).
 *
 * Punto de entrada único para las primitivas de validación y, a futuro, para
 * los schemas de entidad. Las sub-tarjetas P5.3+ agregarán aquí sus re-exports
 * (patient.js, clinical.js, appointment.js, etc.). Por ahora solo re-exporta
 * las primitivas compartidas.
 *
 * El proyecto no define alias de imports, así que los consumidores importan por
 * ruta relativa, p. ej.: import { email, dni } from '../schemas';
 */
export * from './primitives.js';
export * from './patient.js';
export * from './importPaciente.js';
export * from './clinical.js';
export * from './nutricion.js';
export * from './laboratorio.js';
export * from './appointment.js';
export * from './doctor.js';
export * from './settings.js';
export * from './auth.js';
export * from './location.js';
export * from './holiday.js';
