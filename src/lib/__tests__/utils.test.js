// TZ-PIN: formatDateTime lee hora local (getHours/getMinutes). Fijamos TZ AR
// (UTC-3, sin DST) para que el test sea determinístico sin importar el host.
process.env.TZ = 'America/Argentina/Buenos_Aires';

import { describe, it, expect } from 'vitest';
import { formatDate, formatDateTime, canModifyAppointment } from '../utils.js';

// Helpers para construir un appointment_date/start_time a N minutos de "ahora".
function apptAt(offsetMinutes) {
  const target = new Date(Date.now() + offsetMinutes * 60 * 1000);
  const y = target.getFullYear();
  const m = (target.getMonth() + 1).toString().padStart(2, '0');
  const d = target.getDate().toString().padStart(2, '0');
  const hh = target.getHours().toString().padStart(2, '0');
  const mm = target.getMinutes().toString().padStart(2, '0');
  return { appointment_date: `${y}-${m}-${d}`, start_time: `${hh}:${mm}` };
}

describe('canModifyAppointment', () => {
  it('devuelve true si el turno está a más de 1 hora de ahora', () => {
    expect(canModifyAppointment(apptAt(90))).toBe(true);
  });

  it('devuelve false si el turno está a menos de 1 hora de ahora', () => {
    expect(canModifyAppointment(apptAt(30))).toBe(false);
  });

  it('devuelve false si el turno ya pasó', () => {
    expect(canModifyAppointment(apptAt(-30))).toBe(false);
  });

  it('devuelve false si el turno está a exactamente 1 hora (límite exclusivo)', () => {
    expect(canModifyAppointment(apptAt(60))).toBe(false);
  });
});

describe('formatDate', () => {
  it('formatea date-only string YYYY-MM-DD a DD/MM/YYYY', () => {
    expect(formatDate('2026-07-03')).toBe('03/07/2026');
  });

  it('devuelve string vacío si no hay valor', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDate(undefined)).toBe('');
    expect(formatDate('')).toBe('');
  });
});

describe('formatDateTime', () => {
  it('formatea timestamp completo a DD/MM/YYYY HH:mm en hora local (default withTime: true)', () => {
    // 2026-07-03T15:30:00Z == 2026-07-03T12:30:00 en ART (UTC-3)
    expect(formatDateTime('2026-07-03T15:30:00Z')).toBe('03/07/2026 12:30');
  });

  it('con withTime: false devuelve solo DD/MM/YYYY', () => {
    expect(formatDateTime('2026-07-03T15:30:00Z', { withTime: false })).toBe('03/07/2026');
  });

  it('devuelve string vacío si no hay valor', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
  });
});
