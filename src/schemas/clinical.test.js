import { describe, it, expect } from 'vitest';
import { vitalsSchema, medicationSchema, backgroundsSchema } from './clinical.js';

// vitalsForm completo (los 6 campos que capturan handleUpdateVitals y
// handleGuardarConsulta). bmi NO va acá: es calculado en el handler.
const validVitals = {
  altura: '175',
  peso: '78',
  presion: '120/80',
  frec_cardiaca: '72',
  temperatura: '36.5',
  saturacion_o2: '98',
};

describe('vitalsSchema (consultations)', () => {
  it('acepta un set de vitales numéricos válidos', () => {
    expect(vitalsSchema.safeParse(validVitals).success).toBe(true);
  });

  it('acepta todos los vitales vacíos (todos opcionales)', () => {
    const empty = { altura: '', peso: '', presion: '', frec_cardiaca: '', temperatura: '', saturacion_o2: '' };
    expect(vitalsSchema.safeParse(empty).success).toBe(true);
  });

  it('rechaza texto basura en un numérico ("175cm")', () => {
    const r = vitalsSchema.safeParse({ ...validVitals, altura: '175cm' });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].message).toContain('Altura');
    // PHI: el mensaje NO ecoa el valor ingresado.
    expect(r.error.issues[0].message).not.toContain('175cm');
  });

  it('acepta decimal con coma ("36,5") y con punto ("36.5")', () => {
    expect(vitalsSchema.safeParse({ ...validVitals, temperatura: '36,5' }).success).toBe(true);
    expect(vitalsSchema.safeParse({ ...validVitals, temperatura: '36.5' }).success).toBe(true);
  });

  it('presión: "120/80" pasa, "120" falla', () => {
    expect(vitalsSchema.safeParse({ ...validVitals, presion: '120/80' }).success).toBe(true);
    const r = vitalsSchema.safeParse({ ...validVitals, presion: '120' });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].message).toContain('Presión');
  });

  it('transform: "" → null en result.data; un valor válido con espacios alrededor se trimea', () => {
    const r = vitalsSchema.safeParse({ altura: '  175  ', peso: '', presion: '', frec_cardiaca: '72', temperatura: '', saturacion_o2: '' });
    expect(r.success).toBe(true);
    expect(r.data.altura).toBe('175');
    expect(r.data.peso).toBeNull();
    expect(r.data.presion).toBeNull();
    expect(r.data.frec_cardiaca).toBe('72');
    expect(r.data.temperatura).toBeNull();
    expect(r.data.saturacion_o2).toBeNull();
  });

  it('borde: valor de SOLO espacios en un campo con formato → null y PASA (se trata como vacío)', () => {
    // whitespace-only se tolera como vacío: refine deja pasar y el transform lo
    // lleva a null. NO se escribe el espacio; NO se rechaza. (Post-smoke P5.4.)
    const rA = vitalsSchema.safeParse({ ...validVitals, altura: '   ' });
    expect(rA.success).toBe(true);
    expect(rA.data.altura).toBeNull();
    const rP = vitalsSchema.safeParse({ ...validVitals, presion: '   ' });
    expect(rP.success).toBe(true);
    expect(rP.data.presion).toBeNull();
  });
});

describe('medicationSchema (medications)', () => {
  const validMed = {
    medication_name: 'Paracetamol 500mg',
    dosage: '1 comprimido',
    frequency: 'cada 8 hs',
    route: 'Oral',
    notes: '',
  };

  it('acepta una medicación válida', () => {
    expect(medicationSchema.safeParse(validMed).success).toBe(true);
  });

  it('tapa el hueco: solo espacios en un obligatorio ("   ") → falla', () => {
    const r = medicationSchema.safeParse({ ...validMed, medication_name: '   ' });
    expect(r.success).toBe(false);
    expect(r.error.issues[0].message).toContain('Nombre');
  });

  it('exige name, dosage y frequency', () => {
    const r = medicationSchema.safeParse({ medication_name: '', dosage: '', frequency: '', route: 'Oral', notes: '' });
    expect(r.success).toBe(false);
    const paths = r.error.issues.map((i) => i.path[0]);
    for (const f of ['medication_name', 'dosage', 'frequency']) {
      expect(paths).toContain(f);
    }
  });

  it('transform: name/dosage/frequency trimeados; notes "" → null', () => {
    const r = medicationSchema.safeParse({ ...validMed, medication_name: '  Enalapril  ', notes: '   ' });
    expect(r.success).toBe(true);
    expect(r.data.medication_name).toBe('Enalapril');
    expect(r.data.notes).toBeNull();
  });

  it('route es opcional (default lo pone la UI)', () => {
    const { route, ...sinRoute } = validMed;
    expect(medicationSchema.safeParse(sinRoute).success).toBe(true);
  });
});

describe('backgroundsSchema (patient_backgrounds)', () => {
  const validBackgrounds = {
    personal_illnesses: 'HTA',
    surgeries: '',
    hospitalizations: '',
    allergies: 'Penicilina',
    family_history: '',
    habits_smoking: '',
    habits_alcohol: '',
    habits_physical: '',
    habits_diet: '',
    chronic_meds: '',
  };

  it('acepta antecedentes válidos (todo texto libre opcional)', () => {
    expect(backgroundsSchema.safeParse(validBackgrounds).success).toBe(true);
  });

  it('acepta un objeto totalmente vacío', () => {
    expect(backgroundsSchema.safeParse({}).success).toBe(true);
  });

  it('STOP-check: tolera claves extra del spread (created_at/clinic_id/patient_id/updated_at) sin reventar', () => {
    const conExtra = {
      ...validBackgrounds,
      patient_id: '550e8400-e29b-41d4-a716-446655440000',
      clinic_id: '550e8400-e29b-41d4-a716-446655440111',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-07-03T00:00:00.000Z',
    };
    const r = backgroundsSchema.safeParse(conExtra);
    expect(r.success).toBe(true);
    // Las claves extra se descartan (objeto acotado, sin .strict()).
    expect('created_at' in r.data).toBe(false);
    expect('clinic_id' in r.data).toBe(false);
    expect('patient_id' in r.data).toBe(false);
  });

  it('transform: ""/whitespace → null en los campos declarados', () => {
    const r = backgroundsSchema.safeParse({ ...validBackgrounds, surgeries: '   ', family_history: '' });
    expect(r.success).toBe(true);
    expect(r.data.surgeries).toBeNull();
    expect(r.data.family_history).toBeNull();
    expect(r.data.personal_illnesses).toBe('HTA');
  });

  it('regresión bug: tolera null explícito (paciente con datos precargados, columnas NULL en DB)', () => {
    const conNull = { ...validBackgrounds, surgeries: null, hospitalizations: null };
    const r = backgroundsSchema.safeParse(conNull);
    expect(r.success).toBe(true);
    expect(r.data.surgeries).toBeNull();
    expect(r.data.hospitalizations).toBeNull();
    expect(r.data.personal_illnesses).toBe('HTA');
  });
});
