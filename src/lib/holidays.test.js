import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mismo builder chainable "thenable" que clinicalDocuments.test.js/labOrders.test.js:
// cada filtro devuelve el mismo builder; `await query` resuelve { data, error } (o
// { count, error } para el head-count de D9). Permite simular una falla de red/DB
// sin tocar Supabase real — F-AGENDA-CONTROL.7: "offline smoke" obligatorio porque
// esta tarjeta tocó manejo de errores (alta/baja de feriado, D9).
vi.mock('./supabase', () => ({
  supabase: { from: vi.fn() },
}));

import { supabase } from './supabase';
import { listClinicHolidays, createClinicHoliday, deleteClinicHoliday, countActiveAppointmentsOnDate } from './holidays';

function mockQuery(result) {
  const calls = [];
  const push = (name) => (...args) => { calls.push([name, args]); return builder; };
  const builder = {
    calls,
    select: push('select'),
    eq: push('eq'),
    neq: push('neq'),
    gte: push('gte'),
    lte: push('lte'),
    limit: push('limit'),
    order: push('order'),
    insert: push('insert'),
    delete: push('delete'),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  supabase.from.mockReturnValueOnce(builder);
  return builder;
}

beforeEach(() => {
  supabase.from.mockReset();
});

describe('listClinicHolidays', () => {
  it('filtra por clinic_id y ordena por fecha ascendente', async () => {
    const b = mockQuery({ data: [{ id: 'h1', clinic_id: 'c1', holiday_date: '2026-08-01', reason: 'Feriado' }], error: null });
    const result = await listClinicHolidays('c1');
    expect(supabase.from).toHaveBeenCalledWith('clinic_holidays');
    expect(b.calls).toContainEqual(['eq', ['clinic_id', 'c1']]);
    expect(b.calls).toContainEqual(['order', ['holiday_date', { ascending: true }]]);
    expect(result).toEqual([{ id: 'h1', clinic_id: 'c1', holiday_date: '2026-08-01', reason: 'Feriado' }]);
  });

  it('offline smoke: propaga el error si la query falla (red/DB) en vez de devolver [] en silencio', async () => {
    mockQuery({ data: null, error: { message: 'network down' } });
    await expect(listClinicHolidays('c1')).rejects.toBeTruthy();
  });

  // T-FAC-CLEANUP m3: la query ya no queda sin cota — fromDate (Reservar.jsx,
  // solo feriados futuros) y limit (Ajustes.jsx, tope explícito de gestión)
  // son opcionales y no rompen el caller sin options (test de arriba).
  it('aplica gte(holiday_date, fromDate) cuando se pasa fromDate', async () => {
    const b = mockQuery({ data: [], error: null });
    await listClinicHolidays('c1', { fromDate: '2026-07-23' });
    expect(b.calls).toContainEqual(['gte', ['holiday_date', '2026-07-23']]);
  });

  it('aplica limit cuando se pasa limit', async () => {
    const b = mockQuery({ data: [], error: null });
    await listClinicHolidays('c1', { limit: 500 });
    expect(b.calls).toContainEqual(['limit', [500]]);
  });

  it('sin fromDate/limit no llama ni gte ni limit (comportamiento idéntico al de antes de m3)', async () => {
    const b = mockQuery({ data: [], error: null });
    await listClinicHolidays('c1');
    expect(b.calls.some(([name]) => name === 'gte')).toBe(false);
    expect(b.calls.some(([name]) => name === 'limit')).toBe(false);
  });
});

describe('createClinicHoliday', () => {
  it('inserta clinic_id/holiday_date/reason', async () => {
    const b = mockQuery({ error: null });
    await createClinicHoliday({ clinic_id: 'c1', holiday_date: '2026-08-01', reason: 'Feriado' });
    expect(b.calls).toContainEqual(['insert', [{ clinic_id: 'c1', holiday_date: '2026-08-01', reason: 'Feriado' }]]);
  });

  it('offline smoke: si el INSERT falla (red/DB), propaga el error — la UI no debe mostrar éxito falso', async () => {
    mockQuery({ error: { message: 'network down' } });
    await expect(createClinicHoliday({ clinic_id: 'c1', holiday_date: '2026-08-01', reason: 'Feriado' })).rejects.toBeTruthy();
  });

  it('duplicado (UNIQUE clinic_id+holiday_date, 23505) propaga con el code intacto para que la UI lo distinga', async () => {
    mockQuery({ error: { code: '23505', message: 'duplicate key' } });
    await expect(createClinicHoliday({ clinic_id: 'c1', holiday_date: '2026-08-01', reason: 'Feriado' }))
      .rejects.toMatchObject({ code: '23505' });
  });
});

describe('deleteClinicHoliday', () => {
  it('filtra por id y clinic_id (defensa en profundidad, la RLS es la barrera real)', async () => {
    const b = mockQuery({ error: null });
    await deleteClinicHoliday('h1', 'c1');
    expect(b.calls).toContainEqual(['delete', []]);
    expect(b.calls).toContainEqual(['eq', ['id', 'h1']]);
    expect(b.calls).toContainEqual(['eq', ['clinic_id', 'c1']]);
  });

  it('offline smoke: si el DELETE falla, propaga el error en vez de cerrar el diálogo en silencio', async () => {
    mockQuery({ error: { message: 'network down' } });
    await expect(deleteClinicHoliday('h1', 'c1')).rejects.toBeTruthy();
  });
});

describe('countActiveAppointmentsOnDate (D9)', () => {
  it('cuenta turnos con status <> CANCELADO en la fecha dada', async () => {
    const b = mockQuery({ count: 3, error: null });
    const result = await countActiveAppointmentsOnDate('c1', '2026-08-01');
    expect(result).toBe(3);
    expect(b.calls).toContainEqual(['eq', ['clinic_id', 'c1']]);
    expect(b.calls).toContainEqual(['eq', ['appointment_date', '2026-08-01']]);
    expect(b.calls).toContainEqual(['neq', ['status', 'CANCELADO']]);
  });

  it('devuelve 0 si count viene null (sin turnos)', async () => {
    mockQuery({ count: null, error: null });
    const result = await countActiveAppointmentsOnDate('c1', '2026-08-01');
    expect(result).toBe(0);
  });

  it('offline smoke: propaga el error si la query falla — D9 nunca debe leerse en silencio como "0 turnos"', async () => {
    mockQuery({ count: null, error: { message: 'network down' } });
    await expect(countActiveAppointmentsOnDate('c1', '2026-08-01')).rejects.toBeTruthy();
  });
});
