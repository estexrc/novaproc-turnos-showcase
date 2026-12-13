import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mismo builder chainable "thenable" que labOrders.test.js/superAdminService.test.js:
// cada filtro devuelve el mismo builder; `await query` (o `.maybeSingle()`) resuelve
// { data, error }. Permite simular tanto el happy path como una falla de red/DB sin
// tocar Supabase real — F5: "offline smoke del flujo de creación".
vi.mock('./supabase', () => ({
  supabase: { from: vi.fn() },
}));

vi.mock('./audit', () => ({
  logAuditEvent: vi.fn(),
}));

import { supabase } from './supabase';
import { logAuditEvent } from './audit';
import { clinicalDocumentsService } from './clinicalDocuments';

function mockQuery(result) {
  const calls = [];
  const push = (name) => (...args) => { calls.push([name, args]); return builder; };
  const builder = {
    calls,
    select: push('select'),
    eq: push('eq'),
    order: push('order'),
    range: push('range'),
    insert: push('insert'),
    update: push('update'),
    maybeSingle: () => Promise.resolve(result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  supabase.from.mockReturnValueOnce(builder);
  return builder;
}

const REPOSO_FORM_DATA = {
  diagnostico: 'Síndrome gripal',
  dias_reposo: 3,
  fecha_desde: '2026-07-20',
  fecha_hasta: '2026-07-23',
};

beforeEach(() => {
  supabase.from.mockReset();
  logAuditEvent.mockReset();
});

describe('clinicalDocumentsService.listByPatient', () => {
  it('lanza error si patientId o clinicId faltan, sin llamar a supabase', async () => {
    await expect(clinicalDocumentsService.listByPatient({ patientId: null, clinicId: 'c1' })).rejects.toThrow('patientId');
    await expect(clinicalDocumentsService.listByPatient({ patientId: 'p1', clinicId: null })).rejects.toThrow('clinicId');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('arma el filtro completo, pagina y normaliza filas', async () => {
    const b = mockQuery({
      data: [
        { id: 'doc-1', document_type: 'REPOSO', issued_at: '2026-07-20T10:00:00Z', annulled_at: null, doctor: { profile: { full_name: 'Dr. House' } } },
      ],
      error: null,
      count: 1,
    });

    const result = await clinicalDocumentsService.listByPatient({ patientId: 'p1', clinicId: 'c1', offset: 0 });

    expect(supabase.from).toHaveBeenCalledWith('clinical_documents');
    expect(b.calls).toContainEqual(['eq', ['patient_id', 'p1']]);
    expect(b.calls).toContainEqual(['eq', ['clinic_id', 'c1']]);
    expect(result).toEqual({
      rows: [{ id: 'doc-1', document_type: 'REPOSO', issued_at: '2026-07-20T10:00:00Z', annulled_at: null, firmante: 'Dr. House' }],
      total: 1,
      hasMore: false,
    });
  });

  it('propaga el error si la query falla (offline/network)', async () => {
    mockQuery({ data: null, error: { message: 'network down' }, count: null });
    await expect(clinicalDocumentsService.listByPatient({ patientId: 'p1', clinicId: 'c1' })).rejects.toBeTruthy();
  });
});

describe('clinicalDocumentsService.getById', () => {
  it('lanza error si 0 filas (RLS bloqueó o no existe)', async () => {
    mockQuery({ data: null, error: null });
    await expect(clinicalDocumentsService.getById({ documentId: 'doc-1', clinicId: 'c1' }))
      .rejects.toThrow('no existe o no pertenece');
  });
});

describe('clinicalDocumentsService.create', () => {
  it('lanza error si documentType no está en el catálogo, sin llamar a supabase', async () => {
    await expect(clinicalDocumentsService.create({
      patientId: 'p1', clinicId: 'c1', doctorId: 'd1', documentType: 'RECETA', formData: {},
    })).rejects.toThrow('documentType inválido');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('lanza ZodError si form_data no cumple el schema del tipo, sin llamar a supabase', async () => {
    await expect(clinicalDocumentsService.create({
      patientId: 'p1', clinicId: 'c1', doctorId: 'd1', documentType: 'REPOSO', formData: {},
    })).rejects.toBeTruthy();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('offline smoke: si el INSERT falla (error de red/DB), propaga el error y NO registra DOCUMENT_ISSUED', async () => {
    mockQuery({ data: null, error: { message: 'network down' } });

    await expect(clinicalDocumentsService.create({
      patientId: 'p1', clinicId: 'c1', doctorId: 'd1', documentType: 'REPOSO', formData: REPOSO_FORM_DATA,
    })).rejects.toBeTruthy();

    expect(logAuditEvent).not.toHaveBeenCalled();
  });

  it('si RLS bloquea el INSERT (0 filas, sin error de Postgres), también propaga error y no audita', async () => {
    mockQuery({ data: null, error: null });

    await expect(clinicalDocumentsService.create({
      patientId: 'p1', clinicId: 'c1', doctorId: 'd1', documentType: 'REPOSO', formData: REPOSO_FORM_DATA,
    })).rejects.toThrow('No se pudo emitir');

    expect(logAuditEvent).not.toHaveBeenCalled();
  });

  it('en éxito, inserta con clinic_id explícito y registra DOCUMENT_ISSUED con metadata acotada a IDs', async () => {
    const b = mockQuery({ data: { id: 'doc-1' }, error: null });

    const id = await clinicalDocumentsService.create({
      patientId: 'p1', clinicId: 'c1', doctorId: 'd1', documentType: 'REPOSO', formData: REPOSO_FORM_DATA,
    });

    expect(id).toBe('doc-1');
    const insertCall = b.calls.find(([name]) => name === 'insert');
    expect(insertCall[1][0]).toMatchObject({ clinic_id: 'c1', patient_id: 'p1', doctor_id: 'd1', document_type: 'REPOSO' });
    expect(insertCall[1][0].form_data).not.toHaveProperty('secret');

    expect(logAuditEvent).toHaveBeenCalledWith({
      clinic_id: 'c1',
      action: 'DOCUMENT_ISSUED',
      target_table: 'clinical_documents',
      target_id: 'doc-1',
      metadata: { patient_id: 'p1', document_id: 'doc-1', document_type: 'REPOSO' },
    });
  });
});

describe('clinicalDocumentsService.annul', () => {
  it('offline smoke: si el UPDATE falla (error de red/DB), propaga el error y NO registra DOCUMENT_ANNULLED', async () => {
    mockQuery({ data: null, error: { message: 'network down' } });

    await expect(clinicalDocumentsService.annul({
      documentId: 'doc-1', clinicId: 'c1',
    })).rejects.toBeTruthy();

    expect(logAuditEvent).not.toHaveBeenCalled();
  });

  it('si 0 filas afectadas (no es el autor / ya anulado / otra clínica), lanza error genérico y no audita', async () => {
    mockQuery({ data: null, error: null });

    await expect(clinicalDocumentsService.annul({
      documentId: 'doc-1', clinicId: 'c1',
    })).rejects.toThrow('No se pudo anular');

    expect(logAuditEvent).not.toHaveBeenCalled();
  });

  it('el error de 0 filas trae code ANNUL_NO_ROWS_AFFECTED (para que la UI distinga este caso del error de red/servidor)', async () => {
    mockQuery({ data: null, error: null });

    await expect(clinicalDocumentsService.annul({
      documentId: 'doc-1', clinicId: 'c1',
    })).rejects.toMatchObject({ code: 'ANNUL_NO_ROWS_AFFECTED' });
  });

  it('en éxito, registra DOCUMENT_ANNULLED con metadata acotada a IDs (nunca el motivo de UI)', async () => {
    mockQuery({ data: { id: 'doc-1' }, error: null });

    await clinicalDocumentsService.annul({
      documentId: 'doc-1', clinicId: 'c1', patientId: 'p1', documentType: 'REPOSO',
    });

    expect(logAuditEvent).toHaveBeenCalledWith({
      clinic_id: 'c1',
      action: 'DOCUMENT_ANNULLED',
      target_table: 'clinical_documents',
      target_id: 'doc-1',
      metadata: { patient_id: 'p1', document_id: 'doc-1', document_type: 'REPOSO' },
    });
  });

  it('HOTFIX-HCD-DOCS-1 (AUDIT-HCD-DOCS-1 #2): el UPDATE no manda annulled_by — el trigger lo fuerza a auth.uid() server-side', async () => {
    const b = mockQuery({ data: { id: 'doc-1' }, error: null });

    await clinicalDocumentsService.annul({ documentId: 'doc-1', clinicId: 'c1' });

    const updateCall = b.calls.find(([name]) => name === 'update');
    expect(updateCall[1][0]).not.toHaveProperty('annulled_by');
    expect(updateCall[1][0]).toHaveProperty('annulled_at');
  });
});
