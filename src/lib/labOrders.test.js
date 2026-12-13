import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock de Supabase ──────────────────────────────────────────────────────────
// Mismo builder chainable "thenable" que superAdminService.test.js: cada filtro
// devuelve el mismo builder y `await query` resuelve { data, error }. Permite
// afirmar EXACTAMENTE qué filtros arma cada función (incluido el path completo
// del filtro anidado a 2 niveles) sin tocar la base real.
vi.mock('./supabase', () => ({
  supabase: { from: vi.fn() },
}));

import { supabase } from './supabase';
import { labOrdersService } from './labOrders';

function mockQuery(result) {
  const calls = [];
  const push = (name) => (...args) => { calls.push([name, args]); return builder; };
  const builder = {
    calls,
    select: push('select'),
    eq: push('eq'),
    not: push('not'),
    limit: push('limit'),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  supabase.from.mockReturnValueOnce(builder);
  return builder;
}

beforeEach(() => {
  supabase.from.mockReset();
});

describe('labOrdersService.getDeterminacionesGraficables', () => {

  it('lanza error si patientId o clinicId faltan, sin llamar a supabase', async () => {
    await expect(labOrdersService.getDeterminacionesGraficables(null, 'clinic-1')).rejects.toThrow('patientId');
    await expect(labOrdersService.getDeterminacionesGraficables('patient-1', null)).rejects.toThrow('clinicId');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('arma el filtro completo (incluido el path anidado a 2 niveles) con .limit(500)', async () => {
    const b = mockQuery({ data: [], error: null });

    await labOrdersService.getDeterminacionesGraficables('patient-1', 'clinic-1');

    expect(supabase.from).toHaveBeenCalledWith('lab_order_items');
    expect(b.calls).toContainEqual(['eq', ['clinic_id', 'clinic-1']]);
    expect(b.calls).toContainEqual(['not', ['catalog_id', 'is', null]]);
    expect(b.calls).toContainEqual(['eq', ['lab_catalog.es_cualitativo', false]]);
    expect(b.calls).toContainEqual(['not', ['valor', 'is', null]]);
    expect(b.calls).toContainEqual(['eq', ['lab_orders.studies_and_results.patient_id', 'patient-1']]);
    expect(b.calls).toContainEqual(['limit', [500]]);
  });

  it('agrupa por catalog_id, cuenta solo parseables, filtra <2 y ordena por nombre', async () => {
    mockQuery({
      data: [
        { catalog_id: 'cat-glu', valor: '92', lab_catalog: { nombre: 'Glucemia', unidad_sugerida: 'mg/dL', es_cualitativo: false } },
        { catalog_id: 'cat-glu', valor: '105', lab_catalog: { nombre: 'Glucemia', unidad_sugerida: 'mg/dL', es_cualitativo: false } },
        { catalog_id: 'cat-glu', valor: '   ', lab_catalog: { nombre: 'Glucemia', unidad_sugerida: 'mg/dL', es_cualitativo: false } },
        { catalog_id: 'cat-col', valor: '180', lab_catalog: { nombre: 'Colesterol total', unidad_sugerida: 'mg/dL', es_cualitativo: false } },
        { catalog_id: 'cat-ami', valor: '40', lab_catalog: { nombre: 'Amilasa', unidad_sugerida: 'U/L', es_cualitativo: false } },
        { catalog_id: 'cat-ami', valor: '45', lab_catalog: { nombre: 'Amilasa', unidad_sugerida: 'U/L', es_cualitativo: false } },
      ],
      error: null,
    });

    const out = await labOrdersService.getDeterminacionesGraficables('patient-1', 'clinic-1');

    expect(out).toEqual([
      { catalog_id: 'cat-ami', nombre: 'Amilasa', unidad_sugerida: 'U/L', puntos: 2 },
      { catalog_id: 'cat-glu', nombre: 'Glucemia', unidad_sugerida: 'mg/dL', puntos: 2 },
    ]);
  });

  it('lanza error si la query falla', async () => {
    mockQuery({ data: null, error: { message: 'boom' } });
    await expect(labOrdersService.getDeterminacionesGraficables('patient-1', 'clinic-1')).rejects.toBeTruthy();
  });

});

describe('labOrdersService.getResultHistory', () => {

  it('lanza error si patientId, clinicId o catalogId faltan, sin llamar a supabase', async () => {
    await expect(labOrdersService.getResultHistory(null, 'clinic-1', 'cat-1')).rejects.toThrow('patientId');
    await expect(labOrdersService.getResultHistory('patient-1', null, 'cat-1')).rejects.toThrow('clinicId');
    await expect(labOrdersService.getResultHistory('patient-1', 'clinic-1', null)).rejects.toThrow('catalogId');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('arma el filtro completo (incluido el path anidado a 2 niveles) con .limit(500)', async () => {
    const b = mockQuery({ data: [], error: null });

    await labOrdersService.getResultHistory('patient-1', 'clinic-1', 'cat-glu');

    expect(supabase.from).toHaveBeenCalledWith('lab_order_items');
    expect(b.calls).toContainEqual(['eq', ['clinic_id', 'clinic-1']]);
    expect(b.calls).toContainEqual(['eq', ['catalog_id', 'cat-glu']]);
    expect(b.calls).toContainEqual(['eq', ['lab_orders.studies_and_results.patient_id', 'patient-1']]);
    expect(b.calls).toContainEqual(['limit', [500]]);
  });

  it('descarta valores no parseables y ordena ASC por el string ISO de study_date', async () => {
    mockQuery({
      data: [
        { valor: '105', unidad: 'mg/dL', lab_orders: { studies_and_results: { patient_id: 'patient-1', study_date: '2026-03-01' } } },
        { valor: 'Reactivo', unidad: 'mg/dL', lab_orders: { studies_and_results: { patient_id: 'patient-1', study_date: '2026-05-01' } } },
        { valor: '92', unidad: 'mg/dL', lab_orders: { studies_and_results: { patient_id: 'patient-1', study_date: '2026-01-15' } } },
      ],
      error: null,
    });

    const out = await labOrdersService.getResultHistory('patient-1', 'clinic-1', 'cat-glu');

    expect(out).toEqual({
      points: [
        { value: 92, study_date: '2026-01-15', unidad: 'mg/dL' },
        { value: 105, study_date: '2026-03-01', unidad: 'mg/dL' },
      ],
      omitidos: 1,
    });
  });

  it('cuenta omitidos solo para valores no vacíos no parseables (ignora vacío/espacios)', async () => {
    mockQuery({
      data: [
        { valor: '92', unidad: 'mg/dL', lab_orders: { studies_and_results: { patient_id: 'patient-1', study_date: '2026-01-15' } } },
        { valor: '   ', unidad: 'mg/dL', lab_orders: { studies_and_results: { patient_id: 'patient-1', study_date: '2026-02-01' } } },
        { valor: '1.2 (limítrofe)', unidad: 'mg/dL', lab_orders: { studies_and_results: { patient_id: 'patient-1', study_date: '2026-03-01' } } },
      ],
      error: null,
    });

    const out = await labOrdersService.getResultHistory('patient-1', 'clinic-1', 'cat-glu');

    expect(out).toEqual({
      points: [{ value: 92, study_date: '2026-01-15', unidad: 'mg/dL' }],
      omitidos: 1,
    });
  });

  it('lanza error si la query falla', async () => {
    mockQuery({ data: null, error: { message: 'boom' } });
    await expect(labOrdersService.getResultHistory('patient-1', 'clinic-1', 'cat-glu')).rejects.toBeTruthy();
  });

});
