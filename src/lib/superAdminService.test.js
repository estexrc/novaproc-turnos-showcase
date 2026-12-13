import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock de Supabase ──────────────────────────────────────────────────────────
// El builder de PostgREST es chainable y "thenable": cada filtro devuelve el mismo
// builder y `await query` resuelve { data, error, count }. Lo replicamos para poder
// afirmar EXACTAMENTE qué filtros construye cada función (range, count, ilike, etc.)
// sin tocar la base real.
vi.mock('./supabase', () => ({
  supabase: { from: vi.fn() },
}));

import { supabase } from './supabase';
import { superAdminService } from './superAdminService';

/** Crea un builder chainable que registra sus llamadas y resuelve a `result`.
 *  Lo encola en supabase.from para la próxima invocación. */
function mockQuery(result) {
  const calls = [];
  const push = (name) => (...args) => { calls.push([name, args]); return builder; };
  const builder = {
    calls,
    select: push('select'),
    neq: push('neq'),
    in: push('in'),
    eq: push('eq'),
    or: push('or'),
    ilike: push('ilike'),
    order: push('order'),
    range: push('range'),
    limit: push('limit'),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  supabase.from.mockReturnValueOnce(builder);
  return builder;
}

const names = (b) => b.calls.map((c) => c[0]);

beforeEach(() => {
  supabase.from.mockReset();
});

describe('superAdminService.getClinics', () => {
  it('arma select(count:exact) + ilike(name) + order(name) + range, y devuelve {rows,total}', async () => {
    const b = mockQuery({ data: [{ id: '1', name: 'Alfa' }], error: null, count: 7 });

    const out = await superAdminService.getClinics({ page: 2, pageSize: 50, search: '  cli  ' });

    expect(supabase.from).toHaveBeenCalledWith('clinics');
    expect(b.calls).toContainEqual(['select', ['*', { count: 'exact' }]]);
    expect(b.calls).toContainEqual(['ilike', ['name', '%cli%']]);
    expect(b.calls).toContainEqual(['order', ['name', { ascending: true }]]);
    expect(b.calls).toContainEqual(['range', [100, 149]]); // page 2 * 50 → [100, 149]
    expect(out).toEqual({ rows: [{ id: '1', name: 'Alfa' }], total: 7 });
  });

  it('omite ilike cuando no hay search, y omite range sin page/pageSize', async () => {
    const b = mockQuery({ data: [], error: null, count: 0 });

    await superAdminService.getClinics({});

    expect(names(b)).not.toContain('ilike');
    expect(names(b)).not.toContain('range');
    expect(names(b)).toContain('order');
  });

  it('devuelve {rows:[],total:0} ante error', async () => {
    mockQuery({ data: null, error: { message: 'boom' }, count: null });
    const out = await superAdminService.getClinics({ page: 0, pageSize: 50 });
    expect(out).toEqual({ rows: [], total: 0 });
  });
});

describe('superAdminService.getAllClinics', () => {
  it('selecciona solo id,name ordenado por name y devuelve un array', async () => {
    const b = mockQuery({ data: [{ id: '1', name: 'Alfa' }], error: null });

    const out = await superAdminService.getAllClinics();

    expect(supabase.from).toHaveBeenCalledWith('clinics');
    expect(b.calls).toContainEqual(['select', ['id, name']]);
    expect(b.calls).toContainEqual(['order', ['name', { ascending: true }]]);
    expect(out).toEqual([{ id: '1', name: 'Alfa' }]);
  });
});

describe('superAdminService.getStaffProfiles', () => {
  it('aplica neq(superadmin) + in(roles) + eq(clinic) + or(search) + range', async () => {
    const b = mockQuery({ data: [{ id: 'u1' }], error: null, count: 3 });

    const out = await superAdminService.getStaffProfiles({
      page: 0, pageSize: 50, search: 'ju', clinicId: 'c1', roles: ['ADMIN', 'OWNER'],
    });

    expect(supabase.from).toHaveBeenCalledWith('profiles');
    expect(b.calls).toContainEqual(['neq', ['role', 'superadmin']]);
    expect(b.calls).toContainEqual(['in', ['role', ['ADMIN', 'OWNER']]]);
    expect(b.calls).toContainEqual(['eq', ['clinic_id', 'c1']]);
    expect(b.calls).toContainEqual(['or', ['full_name.ilike.%ju%,email.ilike.%ju%']]);
    expect(b.calls).toContainEqual(['order', ['full_name', { ascending: true }]]);
    expect(b.calls).toContainEqual(['range', [0, 49]]);
    expect(out).toEqual({ rows: [{ id: 'u1' }], total: 3 });
  });

  it('omite in/eq/or cuando roles/clinicId/search no se proveen (pero mantiene neq)', async () => {
    const b = mockQuery({ data: [], error: null, count: 0 });

    await superAdminService.getStaffProfiles({ page: 0, pageSize: 50 });

    expect(names(b)).toContain('neq');
    expect(names(b)).not.toContain('in');
    expect(names(b)).not.toContain('eq');
    expect(names(b)).not.toContain('or');
    expect(names(b)).toContain('range');
  });

  it('sanitiza el término de búsqueda (quita , ( ) *)', async () => {
    const b = mockQuery({ data: [], error: null, count: 0 });
    await superAdminService.getStaffProfiles({ page: 0, pageSize: 50, search: 'a,(b)*c' });
    expect(b.calls).toContainEqual(['or', ['full_name.ilike.%abc%,email.ilike.%abc%']]);
  });
});
