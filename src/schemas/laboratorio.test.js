import { describe, it, expect } from 'vitest';
import {
  labOrderItemInputSchema,
  labOrderCreateSchema,
  labResultItemSchema,
  labResultsSaveSchema,
} from './laboratorio.js';

const CATALOG_ID = '550e8400-e29b-41d4-a716-446655440000';
const DOCTOR_ID = '550e8400-e29b-41d4-a716-446655440111';

describe('labOrderItemInputSchema', () => {
  it('acepta un ítem de catálogo (solo catalog_id)', () => {
    expect(labOrderItemInputSchema.safeParse({ catalog_id: CATALOG_ID }).success).toBe(true);
  });

  it('acepta un ítem de texto libre (solo nombre_libre)', () => {
    expect(labOrderItemInputSchema.safeParse({ nombre_libre: 'Glucemia' }).success).toBe(true);
  });

  it('rechaza cuando vienen los dos a la vez', () => {
    const r = labOrderItemInputSchema.safeParse({ catalog_id: CATALOG_ID, nombre_libre: 'Glucemia' });
    expect(r.success).toBe(false);
  });

  it('rechaza cuando no viene ninguno de los dos', () => {
    const r = labOrderItemInputSchema.safeParse({});
    expect(r.success).toBe(false);
  });

  it('rechaza nombre_libre de solo espacios (trim min 1)', () => {
    const r = labOrderItemInputSchema.safeParse({ nombre_libre: '   ' });
    expect(r.success).toBe(false);
  });

  it('trimea nombre_libre con espacios alrededor', () => {
    const r = labOrderItemInputSchema.safeParse({ nombre_libre: '  Hematocrito  ' });
    expect(r.success).toBe(true);
    expect(r.data.nombre_libre).toBe('Hematocrito');
  });
});

describe('labOrderCreateSchema', () => {
  const baseInterna = {
    origen_tipo: 'INTERNA',
    study_date: '2026-07-07',
    doctor_id: DOCTOR_ID,
    items: [{ catalog_id: CATALOG_ID }],
  };

  it('acepta una orden INTERNA válida con doctor_id', () => {
    const r = labOrderCreateSchema.safeParse(baseInterna);
    expect(r.success).toBe(true);
  });

  it('rechaza INTERNA sin doctor_id', () => {
    const { doctor_id: _doctorId, ...sinDoctor } = baseInterna;
    const r = labOrderCreateSchema.safeParse(sinDoctor);
    expect(r.success).toBe(false);
    expect(r.error.issues.some((i) => i.path.includes('doctor_id'))).toBe(true);
  });

  it('acepta EXTERNA sin doctor_id', () => {
    const r = labOrderCreateSchema.safeParse({
      origen_tipo: 'EXTERNA',
      study_date: '2026-06-20',
      laboratorio_origen: 'Laboratorio Central Rosario',
      items: [{ nombre_libre: 'HbA1c' }],
    });
    expect(r.success).toBe(true);
  });

  it('rechaza origen_tipo inválido', () => {
    const r = labOrderCreateSchema.safeParse({ ...baseInterna, origen_tipo: 'OTRO' });
    expect(r.success).toBe(false);
  });

  it('rechaza items vacío (mínimo 1)', () => {
    const r = labOrderCreateSchema.safeParse({ ...baseInterna, items: [] });
    expect(r.success).toBe(false);
  });

  it('rechaza study_date con formato inválido', () => {
    const r = labOrderCreateSchema.safeParse({ ...baseInterna, study_date: '07/07/2026' });
    expect(r.success).toBe(false);
  });

  it('propaga un ítem inválido dentro del array (ninguno de los dos campos)', () => {
    const r = labOrderCreateSchema.safeParse({ ...baseInterna, items: [{}] });
    expect(r.success).toBe(false);
  });

  it('transform: laboratorio_origen "" → null; doctor_id ausente → null', () => {
    const r = labOrderCreateSchema.safeParse({
      origen_tipo: 'EXTERNA',
      study_date: '2026-06-20',
      laboratorio_origen: '   ',
      items: [{ nombre_libre: 'HbA1c' }],
    });
    expect(r.success).toBe(true);
    expect(r.data.laboratorio_origen).toBeNull();
    expect(r.data.doctor_id).toBeNull();
  });

  it('acepta items mixtos: catálogo + texto libre en la misma orden', () => {
    const r = labOrderCreateSchema.safeParse({
      ...baseInterna,
      items: [{ catalog_id: CATALOG_ID }, { nombre_libre: 'Determinación fuera de catálogo' }],
    });
    expect(r.success).toBe(true);
    expect(r.data.items).toHaveLength(2);
  });
});

describe('labResultItemSchema', () => {
  it('acepta un ítem con valor cargado', () => {
    expect(labResultItemSchema.safeParse({ id: CATALOG_ID, valor: '92' }).success).toBe(true);
  });

  it('acepta valor vacío (sin resultado todavía)', () => {
    expect(labResultItemSchema.safeParse({ id: CATALOG_ID, valor: '' }).success).toBe(true);
  });

  it('rechaza id inválido (no uuid)', () => {
    expect(labResultItemSchema.safeParse({ id: 'no-es-un-uuid', valor: '92' }).success).toBe(false);
  });

  it('rechaza cuando falta valor', () => {
    expect(labResultItemSchema.safeParse({ id: CATALOG_ID }).success).toBe(false);
  });
});

describe('labResultsSaveSchema', () => {
  const baseItems = [{ id: CATALOG_ID, valor: '92' }];

  it('acepta guardado parcial (marcar_completa false, sin completada_el)', () => {
    const r = labResultsSaveSchema.safeParse({ items: baseItems, marcar_completa: false });
    expect(r.success).toBe(true);
  });

  it('acepta ítems con valor vacío en guardado parcial', () => {
    const r = labResultsSaveSchema.safeParse({
      items: [{ id: CATALOG_ID, valor: '' }],
      marcar_completa: false,
    });
    expect(r.success).toBe(true);
  });

  it('rechaza marcar_completa=true sin completada_el', () => {
    const r = labResultsSaveSchema.safeParse({ items: baseItems, marcar_completa: true });
    expect(r.success).toBe(false);
    expect(r.error.issues.some((i) => i.path.includes('completada_el'))).toBe(true);
  });

  it('acepta marcar_completa=true con completada_el', () => {
    const r = labResultsSaveSchema.safeParse({
      items: baseItems,
      marcar_completa: true,
      completada_el: '2026-07-08',
    });
    expect(r.success).toBe(true);
  });

  it('rechaza study_date... rechaza completada_el con formato inválido', () => {
    const r = labResultsSaveSchema.safeParse({
      items: baseItems,
      marcar_completa: true,
      completada_el: '08/07/2026',
    });
    expect(r.success).toBe(false);
  });

  it('rechaza items vacío (mínimo 1)', () => {
    const r = labResultsSaveSchema.safeParse({ items: [], marcar_completa: false });
    expect(r.success).toBe(false);
  });

  it('transform: laboratorio_origen "" → null; completada_el ausente → null', () => {
    const r = labResultsSaveSchema.safeParse({
      items: baseItems,
      marcar_completa: false,
      laboratorio_origen: '   ',
    });
    expect(r.success).toBe(true);
    expect(r.data.laboratorio_origen).toBeNull();
    expect(r.data.completada_el).toBeNull();
  });

  it('acepta laboratorio_origen con texto (EXTERNA)', () => {
    const r = labResultsSaveSchema.safeParse({
      items: baseItems,
      marcar_completa: false,
      laboratorio_origen: 'Laboratorio Central Rosario',
    });
    expect(r.success).toBe(true);
    expect(r.data.laboratorio_origen).toBe('Laboratorio Central Rosario');
  });
});
