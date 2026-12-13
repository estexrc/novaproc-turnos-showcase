import { describe, it, expect } from 'vitest';
import {
  citaSchema,
  citaEspontaneaSchema,
  bloqueoSchema,
  rescheduleSchema,
  rangeBlockFormSchema,
} from './appointment.js';
import { uuid } from './primitives.js';

// UUIDs v4 válidos (version nibble 4, variant nibble 8-b) — como los que emite
// Supabase (uuid_generate_v4 / gen_random_uuid).
const DOCTOR = '550e8400-e29b-41d4-a716-446655440000';
const CLINIC = '11111111-2222-4333-8444-555555555555';
const PATIENT = '99999999-8888-4777-a666-555555555555';

const validCita = {
  patient_id: PATIENT,
  doctor_id: DOCTOR,
  clinic_id: CLINIC,
  appointment_date: '2026-07-05',
  start_time: '09:30',
  status: 'CONFIRMADO',
  duration_minutes: 30,
};

const validBloqueo = {
  doctor_id: DOCTOR,
  clinic_id: CLINIC,
  appointment_date: '2026-07-05',
  start_time: '09:30',
  status: 'BLOCKED',
  cancellation_reason: 'Congreso',
  price: 0,
  duration_minutes: 30,
};

describe('uuid primitive (formato genérico — acepta ids legibles del seed de dev)', () => {
  it('acepta los ids legibles del seed (aaaa.../bbbb.../cccc...)', () => {
    expect(uuid.safeParse('aaaaaaaa-aaaa-aaaa-aaaa-000000000001').success).toBe(true);
    expect(uuid.safeParse('bbbbbbbb-bbbb-bbbb-bbbb-000000000009').success).toBe(true);
    expect(uuid.safeParse('cccccccc-cccc-cccc-cccc-000100000002').success).toBe(true);
  });

  it('acepta un UUID v4 real (Supabase gen_random_uuid)', () => {
    expect(uuid.safeParse('550e8400-e29b-41d4-a716-446655440000').success).toBe(true);
  });

  it('rechaza strings que no tienen forma de uuid', () => {
    expect(uuid.safeParse('no-uuid').success).toBe(false);
    expect(uuid.safeParse('').success).toBe(false);
  });
});

describe('citaSchema (PA20 nueva / TU4 / CA5)', () => {
  it('acepta un payload de cita completo', () => {
    expect(citaSchema.safeParse(validCita).success).toBe(true);
  });

  it('rechaza patient_id null (cierra hueco PA20/TU5)', () => {
    const r = citaSchema.safeParse({ ...validCita, patient_id: null });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('patient_id');
  });

  it('rechaza patient_id ausente', () => {
    const { patient_id, ...sinPaciente } = validCita;
    expect(citaSchema.safeParse(sinPaciente).success).toBe(false);
  });

  it('rechaza fecha de calendario inválida (mes 13, 30 de febrero) y formatos rotos', () => {
    expect(citaSchema.safeParse({ ...validCita, appointment_date: '2026-13-01' }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, appointment_date: '2026-02-30' }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, appointment_date: '05/07/2026' }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, appointment_date: '2026-7-5' }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, appointment_date: '2026-07-05' }).success).toBe(true);
  });

  it('rechaza hora mal formada (25:00)', () => {
    expect(citaSchema.safeParse({ ...validCita, start_time: '25:00' }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, start_time: '9:30' }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, start_time: '09:60' }).success).toBe(false);
  });

  it('rechaza doctor_id / clinic_id no-uuid', () => {
    expect(citaSchema.safeParse({ ...validCita, doctor_id: '' }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, clinic_id: undefined }).success).toBe(false);
  });

  it('rechaza status fuera del enum', () => {
    expect(citaSchema.safeParse({ ...validCita, status: 'INVENTADO' }).success).toBe(false);
  });

  it('rechaza duration_minutes ausente, no-entero, cero o negativo (F-TURNO-DUR FTD.3)', () => {
    const { duration_minutes: _duration_minutes, ...sinDuracion } = validCita;
    expect(citaSchema.safeParse(sinDuracion).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, duration_minutes: 0 }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, duration_minutes: -15 }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, duration_minutes: 30.5 }).success).toBe(false);
    expect(citaSchema.safeParse({ ...validCita, duration_minutes: 60 }).success).toBe(true);
  });
});

describe('citaEspontaneaSchema (TU5)', () => {
  const validEspontanea = {
    ...validCita,
    status: 'ASISTIÓ',
    tipo: 'ESPONTANEO',
    es_sobreturno: true,
    prioridad_orden: 99,
  };

  it('acepta un payload espontáneo completo', () => {
    expect(citaEspontaneaSchema.safeParse(validEspontanea).success).toBe(true);
  });

  it('acepta status ASISTIÓ (enum lo contempla)', () => {
    expect(citaEspontaneaSchema.safeParse({ ...validEspontanea, es_sobreturno: false, prioridad_orden: 0 }).success).toBe(true);
  });

  it('rechaza si falta patient_id', () => {
    const { patient_id, ...sinPaciente } = validEspontanea;
    expect(citaEspontaneaSchema.safeParse(sinPaciente).success).toBe(false);
  });

  it('rechaza es_sobreturno no booleano', () => {
    expect(citaEspontaneaSchema.safeParse({ ...validEspontanea, es_sobreturno: 'si' }).success).toBe(false);
  });
});

describe('bloqueoSchema (CA6 / bloque de CA7)', () => {
  it('acepta un bloqueo sin patient_id', () => {
    expect(bloqueoSchema.safeParse(validBloqueo).success).toBe(true);
  });

  it('acepta motivo ausente (cancellation_reason opcional)', () => {
    const { cancellation_reason, ...sinMotivo } = validBloqueo;
    expect(bloqueoSchema.safeParse(sinMotivo).success).toBe(true);
  });

  it('rechaza price ausente/no numérico', () => {
    const { price, ...sinPrice } = validBloqueo;
    expect(bloqueoSchema.safeParse(sinPrice).success).toBe(false);
    expect(bloqueoSchema.safeParse({ ...validBloqueo, price: '0' }).success).toBe(false);
  });

  it('rechaza fecha/hora mal formadas', () => {
    expect(bloqueoSchema.safeParse({ ...validBloqueo, appointment_date: '2026/07/05' }).success).toBe(false);
    expect(bloqueoSchema.safeParse({ ...validBloqueo, start_time: '25:00' }).success).toBe(false);
  });

  it('rechaza duration_minutes ausente, cero o negativo (F-TURNO-DUR FTD.3)', () => {
    const { duration_minutes: _duration_minutes, ...sinDuracion } = validBloqueo;
    expect(bloqueoSchema.safeParse(sinDuracion).success).toBe(false);
    expect(bloqueoSchema.safeParse({ ...validBloqueo, duration_minutes: 0 }).success).toBe(false);
    expect(bloqueoSchema.safeParse({ ...validBloqueo, duration_minutes: -30 }).success).toBe(false);
  });
});

describe('rescheduleSchema (PA20 reschedule — UPDATE parcial)', () => {
  const validReschedule = {
    appointment_date: '2026-07-05',
    start_time: '10:00',
    status: 'CONFIRMADO',
    duration_minutes: 30,
  };

  it('acepta los campos mutables + duration_minutes (sin location_id, opcional)', () => {
    const r = rescheduleSchema.safeParse(validReschedule);
    expect(r.success).toBe(true);
  });

  it('acepta location_id cuando el slot nuevo lo trae (F-LOCATIONS D6)', () => {
    const r = rescheduleSchema.safeParse({ ...validReschedule, location_id: DOCTOR });
    expect(r.success).toBe(true);
  });

  it('acepta location_id null (slot heredado de un bloque sin lugar)', () => {
    const r = rescheduleSchema.safeParse({ ...validReschedule, location_id: null });
    expect(r.success).toBe(true);
  });

  it('rechaza hora inválida', () => {
    expect(rescheduleSchema.safeParse({ ...validReschedule, start_time: '24:15' }).success).toBe(false);
  });

  it('rechaza duration_minutes ausente, cero o negativo (F-LOCATIONS D6, cierra el hueco D3.1.8)', () => {
    const { duration_minutes: _duration_minutes, ...sinDuracion } = validReschedule;
    expect(rescheduleSchema.safeParse(sinDuracion).success).toBe(false);
    expect(rescheduleSchema.safeParse({ ...validReschedule, duration_minutes: 0 }).success).toBe(false);
    expect(rescheduleSchema.safeParse({ ...validReschedule, duration_minutes: -15 }).success).toBe(false);
  });
});

describe('rangeBlockFormSchema (CA7 — input de formulario)', () => {
  const validRange = {
    doctor_id: DOCTOR,
    startDate: '2026-07-05',
    endDate: '2026-07-10',
    startTime: '09:00',
    endTime: '18:00',
    days: ['1', '2', '3'],
    reason: 'Vacaciones',
  };

  it('acepta un rango válido', () => {
    expect(rangeBlockFormSchema.safeParse(validRange).success).toBe(true);
  });

  it('rechaza days vacío', () => {
    const r = rangeBlockFormSchema.safeParse({ ...validRange, days: [] });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('days');
  });

  it('acepta reason ausente', () => {
    const { reason, ...sinReason } = validRange;
    expect(rangeBlockFormSchema.safeParse(sinReason).success).toBe(true);
  });

  it('rechaza fechas/horas mal formadas', () => {
    expect(rangeBlockFormSchema.safeParse({ ...validRange, startDate: '5-7-2026' }).success).toBe(false);
    expect(rangeBlockFormSchema.safeParse({ ...validRange, endTime: '18:70' }).success).toBe(false);
  });
});
