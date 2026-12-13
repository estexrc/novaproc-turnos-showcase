import { describe, it, expect } from 'vitest';
import { patientSchema, patientSelfSchema } from './patient.js';

// Fixture base VÁLIDO sin cobertura (health_insurance_id "" = sin cobertura).
const validNoCoverage = {
  full_name: 'Juan Pérez',
  dni: '12345678',
  phone: '+54 9 341 1234567',
  birth_date: '1990-05-15',
  address: 'Calle Falsa 123',
  biological_sex: 'Masculino',
  emergency_contact: 'María 341 555',
  email: '',
  gender: '',
  ocupacion: '',
  health_insurance_id: '',
  obra_social: '',
  plan_obra_social: '',
  numero_afiliado: '',
  nhc: '',
};

const A_UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('patientSchema (base — PAC3/PAC6)', () => {
  it('acepta un paciente válido sin cobertura', () => {
    expect(patientSchema.safeParse(validNoCoverage).success).toBe(true);
  });

  it('exige los campos obligatorios de presencia', () => {
    const empty = { ...validNoCoverage, full_name: '', dni: '', phone: '', birth_date: '', address: '', biological_sex: '', emergency_contact: '' };
    const r = patientSchema.safeParse(empty);
    expect(r.success).toBe(false);
    const paths = r.error.issues.map((i) => i.path[0]);
    for (const f of ['full_name', 'dni', 'phone', 'birth_date', 'address', 'biological_sex', 'emergency_contact']) {
      expect(paths).toContain(f);
    }
  });

  it('email: vacío permitido, inválido rechazado, válido aceptado', () => {
    expect(patientSchema.safeParse({ ...validNoCoverage, email: '' }).success).toBe(true);
    expect(patientSchema.safeParse({ ...validNoCoverage, email: 'no-es-mail' }).success).toBe(false);
    expect(patientSchema.safeParse({ ...validNoCoverage, email: 'a@b.com' }).success).toBe(true);
  });

  it('SIN cobertura ("" ): plan y afiliado NO son obligatorios', () => {
    const r = patientSchema.safeParse({ ...validNoCoverage, health_insurance_id: '', plan_obra_social: '', numero_afiliado: '' });
    expect(r.success).toBe(true);
  });

  it('CON cobertura (uuid): plan y afiliado son obligatorios', () => {
    const r = patientSchema.safeParse({ ...validNoCoverage, health_insurance_id: A_UUID, plan_obra_social: '', numero_afiliado: '' });
    expect(r.success).toBe(false);
    const paths = r.error.issues.map((i) => i.path[0]);
    expect(paths).toContain('plan_obra_social');
    expect(paths).toContain('numero_afiliado');
  });

  it('CON cobertura completa: parsea y conserva el uuid', () => {
    const r = patientSchema.safeParse({ ...validNoCoverage, health_insurance_id: A_UUID, plan_obra_social: 'Plan 210', numero_afiliado: '000123' });
    expect(r.success).toBe(true);
    expect(r.data.health_insurance_id).toBe(A_UUID);
    expect(r.data.plan_obra_social).toBe('Plan 210');
  });

  it('transform: ""/whitespace opcionales → null en result.data', () => {
    const r = patientSchema.safeParse({ ...validNoCoverage, gender: '   ', ocupacion: '', obra_social: '', numero_afiliado: '', nhc: '' });
    expect(r.success).toBe(true);
    expect(r.data.gender).toBeNull();
    expect(r.data.ocupacion).toBeNull();
    expect(r.data.obra_social).toBeNull();
    expect(r.data.numero_afiliado).toBeNull();
    expect(r.data.nhc).toBeNull();
    expect(r.data.health_insurance_id).toBeNull();
  });
});

describe('patientSelfSchema (variante PA12)', () => {
  const validSelf = {
    full_name: 'Ana Gómez',
    dni: '87654321',
    birth_date: '1985-01-01',
    biological_sex: 'Femenino',
    phone: '+54 9 341 7654321',
    email: 'ana@x.com',
    health_insurance_id: '',
    plan_obra_social: '',
    numero_afiliado: '',
    obra_social: '',
  };

  it('acepta un self-form válido sin cobertura', () => {
    expect(patientSelfSchema.safeParse(validSelf).success).toBe(true);
  });

  it('mantiene la regla condicional de cobertura', () => {
    const r = patientSelfSchema.safeParse({ ...validSelf, health_insurance_id: A_UUID });
    expect(r.success).toBe(false);
    const paths = r.error.issues.map((i) => i.path[0]);
    expect(paths).toContain('plan_obra_social');
    expect(paths).toContain('numero_afiliado');
  });

  it('NO incluye los campos que el paciente no edita (address/gender/ocupacion/emergency_contact/nhc)', () => {
    const r = patientSelfSchema.safeParse(validSelf);
    expect(r.success).toBe(true);
    expect('address' in r.data).toBe(false);
    expect('gender' in r.data).toBe(false);
    expect('ocupacion' in r.data).toBe(false);
    expect('emergency_contact' in r.data).toBe(false);
    expect('nhc' in r.data).toBe(false);
  });
});
