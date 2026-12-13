import { describe, it, expect } from 'vitest';
import { doctorSchema, doctorEditSchema, doctorFichaSchema, licenseNumber, reservationMaxDays } from './doctor.js';

const validAlta = {
  full_name: 'Ana López',
  email: 'ana.lopez@clinica.com',
  dni: '30123456',
  password: 'clavesegura123',
  specialty: 'Kinesiología',
  license_number: 'MP 12345',
  matricula_emisor: 'Colegio de Médicos',
  matricula_provincia: 'santa-fe',
  matricula_estado: 'HABILITADA',
  bio: '',
};

describe('doctorSchema (alta — PR2)', () => {
  it('acepta un alta completa y válida', () => {
    expect(doctorSchema.safeParse(validAlta).success).toBe(true);
  });

  it('rechaza matrícula laxa sin prefijo MN/MP', () => {
    const r = doctorSchema.safeParse({ ...validAlta, license_number: '12345' });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('license_number');
  });

  it('acepta variantes de formato de matrícula (MN/MP, con o sin punto/espacio)', () => {
    for (const v of ['MP12345', 'MP 12345', 'M.P. 12345', 'mn123456']) {
      expect(doctorSchema.safeParse({ ...validAlta, license_number: v }).success).toBe(true);
    }
  });

  it('dni: rechaza no-numérico, acepta 7 u 8 dígitos', () => {
    expect(doctorSchema.safeParse({ ...validAlta, dni: 'abc1234' }).success).toBe(false);
    expect(doctorSchema.safeParse({ ...validAlta, dni: '1234567' }).success).toBe(true);
    expect(doctorSchema.safeParse({ ...validAlta, dni: '12345678' }).success).toBe(true);
  });

  it('exige emisor/provincia/estado de matrícula (gating SISA)', () => {
    const r = doctorSchema.safeParse({ ...validAlta, matricula_emisor: '', matricula_provincia: '', matricula_estado: undefined });
    expect(r.success).toBe(false);
    const paths = r.error.issues.map((i) => i.path[0]);
    expect(paths).toContain('matricula_emisor');
    expect(paths).toContain('matricula_provincia');
    expect(paths).toContain('matricula_estado');
  });

  it('password: rechaza menos de 8 caracteres', () => {
    expect(doctorSchema.safeParse({ ...validAlta, password: '1234567' }).success).toBe(false);
  });
});

describe('doctorEditSchema (edición admin/owner — PR3)', () => {
  const validEdit = {
    dni: '30123456',
    phone: '+54 9 341 1234567',
    specialty: 'Kinesiología',
    license_number: 'MP 12345',
    matricula_emisor: '',
    matricula_provincia: '',
    matricula_estado: undefined,
    bio: '',
  };

  it('acepta edición sin datos de emisor/provincia/estado (matrícula opcional)', () => {
    expect(doctorEditSchema.safeParse(validEdit).success).toBe(true);
  });

  it('mismo regex estricto de matrícula que el alta', () => {
    expect(doctorEditSchema.safeParse({ ...validEdit, license_number: '12345' }).success).toBe(false);
  });

  it('dni estricto: "abc1234" falla, "1234567" pasa', () => {
    expect(doctorEditSchema.safeParse({ ...validEdit, dni: 'abc1234' }).success).toBe(false);
    expect(doctorEditSchema.safeParse({ ...validEdit, dni: '1234567' }).success).toBe(true);
  });

  it('no exige identidad (full_name/email/password no forman parte del shape)', () => {
    const r = doctorEditSchema.safeParse(validEdit);
    expect(r.success).toBe(true);
    expect('full_name' in r.data).toBe(false);
    expect('email' in r.data).toBe(false);
    expect('password' in r.data).toBe(false);
  });
});

describe('doctorFichaSchema (self-edit — AJ3)', () => {
  const validFicha = {
    specialty: 'Kinesiología',
    license_number: 'MP 12345',
    bio: '',
    matricula_emisor: '',
    matricula_provincia: '',
    matricula_estado: 'HABILITADA',
  };

  it('acepta ficha sin emisor/provincia (opcionales)', () => {
    expect(doctorFichaSchema.safeParse(validFicha).success).toBe(true);
  });

  it('no incluye dni/phone (esa pantalla no los edita)', () => {
    const r = doctorFichaSchema.safeParse(validFicha);
    expect(r.success).toBe(true);
    expect('dni' in r.data).toBe(false);
    expect('phone' in r.data).toBe(false);
  });

  it('mismo regex estricto de matrícula que alta/edición', () => {
    expect(doctorFichaSchema.safeParse({ ...validFicha, license_number: '12345' }).success).toBe(false);
  });
});

describe('reservationMaxDays (F-AGENDA-CONTROL D1)', () => {
  it('acepta string vacío como "sin límite" (null)', () => {
    const r = reservationMaxDays.safeParse('');
    expect(r.success).toBe(true);
    expect(r.data).toBe(null);
  });

  it('acepta undefined (campo no tocado) sin exigirlo', () => {
    expect(reservationMaxDays.safeParse(undefined).success).toBe(true);
  });

  it('acepta null directo como "sin límite"', () => {
    const r = reservationMaxDays.safeParse(null);
    expect(r.success).toBe(true);
    expect(r.data).toBe(null);
  });

  it('coerciona un string numérico a number', () => {
    const r = reservationMaxDays.safeParse('30');
    expect(r.success).toBe(true);
    expect(r.data).toBe(30);
  });

  it('acepta 0 (ventana de un solo día: solo hoy)', () => {
    const r = reservationMaxDays.safeParse('0');
    expect(r.success).toBe(true);
    expect(r.data).toBe(0);
  });

  it('rechaza negativos', () => {
    expect(reservationMaxDays.safeParse('-5').success).toBe(false);
  });

  it('rechaza no-enteros', () => {
    expect(reservationMaxDays.safeParse('3.5').success).toBe(false);
  });

  it('doctorEditSchema: acepta el campo ausente y lo transforma cuando viene vacío', () => {
    const base = {
      dni: '30123456', phone: '+54 9 341 1234567', specialty: 'Kinesiología',
      license_number: 'MP 12345', matricula_emisor: '', matricula_provincia: '',
      matricula_estado: undefined, bio: '',
    };
    const r1 = doctorEditSchema.safeParse(base);
    expect(r1.success).toBe(true);
    const r2 = doctorEditSchema.safeParse({ ...base, reservation_max_days: '' });
    expect(r2.success).toBe(true);
    expect(r2.data.reservation_max_days).toBe(null);
    const r3 = doctorEditSchema.safeParse({ ...base, reservation_max_days: '15' });
    expect(r3.success).toBe(true);
    expect(r3.data.reservation_max_days).toBe(15);
  });

  it('doctorFichaSchema: incluye reservation_max_days (a diferencia de dni/phone)', () => {
    const r = doctorFichaSchema.safeParse({
      specialty: 'Kinesiología', license_number: 'MP 12345', bio: '',
      matricula_emisor: '', matricula_provincia: '', matricula_estado: 'HABILITADA',
      reservation_max_days: '7',
    });
    expect(r.success).toBe(true);
    expect(r.data.reservation_max_days).toBe(7);
  });
});

describe('licenseNumber (primitiva compartida)', () => {
  it('rechaza formato laxo sin MN/MP', () => {
    expect(licenseNumber.safeParse('12345').success).toBe(false);
  });
  it('acepta MN/MP con 4 a 6 dígitos', () => {
    expect(licenseNumber.safeParse('MN1234').success).toBe(true);
    expect(licenseNumber.safeParse('MP123456').success).toBe(true);
  });
});
