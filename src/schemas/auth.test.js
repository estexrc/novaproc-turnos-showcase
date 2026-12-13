import { describe, it, expect } from 'vitest';
import { registerSchema, passwordChangeSchema } from './auth.js';
import { fechaNacimiento } from './primitives.js';

const validRegister = {
  full_name: 'Juan Pérez',
  dni: '30123456',
  email: 'juan.perez@ejemplo.com',
  password: 'clavesegura123',
  fecha_nac: '1990-05-20',
  accepted_terms: true,
};

describe('registerSchema (AU2 — auto-registro paciente)', () => {
  it('acepta un registro completo y válido', () => {
    expect(registerSchema.safeParse(validRegister).success).toBe(true);
  });

  it('password: rechaza menos de 8 caracteres', () => {
    const r = registerSchema.safeParse({ ...validRegister, password: '1234567' });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('password');
  });

  it('full_name: rechaza 1 solo caracter (alineado a la primitiva nombre, min 2)', () => {
    const r = registerSchema.safeParse({ ...validRegister, full_name: 'A' });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('full_name');
  });

  it('fecha_nac: rechaza año anterior a 1900', () => {
    const r = registerSchema.safeParse({ ...validRegister, fecha_nac: '1899-01-01' });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('fecha_nac');
  });

  it('fecha_nac: rechaza fecha futura', () => {
    const r = registerSchema.safeParse({ ...validRegister, fecha_nac: '2030-01-01' });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('fecha_nac');
  });

  it('accepted_terms: rechaza false', () => {
    const r = registerSchema.safeParse({ ...validRegister, accepted_terms: false });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('accepted_terms');
  });

  it('dni: mismo formato estricto de la primitiva (7 u 8 dígitos)', () => {
    expect(registerSchema.safeParse({ ...validRegister, dni: 'abc1234' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...validRegister, dni: '1234567' }).success).toBe(true);
  });

  it('email: rechaza formato inválido', () => {
    expect(registerSchema.safeParse({ ...validRegister, email: 'no-es-un-email' }).success).toBe(false);
  });
});

describe('passwordChangeSchema (AU5 reset password + AU7 PasswordUpdateGate)', () => {
  it('acepta password >= 8 con confirmación coincidente', () => {
    const r = passwordChangeSchema.safeParse({ password: 'clavesegura123', confirmPassword: 'clavesegura123' });
    expect(r.success).toBe(true);
  });

  it('rechaza password de menos de 8 caracteres', () => {
    const r = passwordChangeSchema.safeParse({ password: '1234567', confirmPassword: '1234567' });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('password');
  });

  it('rechaza cuando password y confirmPassword no coinciden', () => {
    const r = passwordChangeSchema.safeParse({ password: 'clavesegura123', confirmPassword: 'otraclave123' });
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.path[0])).toContain('confirmPassword');
  });
});

describe('fechaNacimiento (primitiva)', () => {
  it('acepta fecha válida dentro de rango', () => {
    expect(fechaNacimiento.safeParse('1990-05-20').success).toBe(true);
  });

  it('rechaza vacío', () => {
    expect(fechaNacimiento.safeParse('').success).toBe(false);
  });

  it('rechaza formato no-calendario (30 de febrero)', () => {
    expect(fechaNacimiento.safeParse('2020-02-30').success).toBe(false);
  });

  it('rechaza año 1899 y acepta el límite 1900', () => {
    expect(fechaNacimiento.safeParse('1899-12-31').success).toBe(false);
    expect(fechaNacimiento.safeParse('1900-01-01').success).toBe(true);
  });

  it('rechaza fecha futura', () => {
    expect(fechaNacimiento.safeParse('2030-01-01').success).toBe(false);
  });
});
