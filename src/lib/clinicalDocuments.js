import { supabase } from './supabase';
import { logAuditEvent } from './audit';
import { FORM_SCHEMA_BY_TYPE, DOCUMENT_TYPES } from '../schemas/clinicalDocuments.js';

const PAGE_SIZE = 20;

// Embed doctor -> profiles con hint FK explícito (Bug #10: doctors tiene DOS
// FKs a profiles — doctors_id_fkey y doctors_sisa_verified_by_fkey — hint
// siempre obligatorio para evitar PGRST201). Mismo patrón que labOrders.js.
const LIST_SELECT = `
  id,
  document_type,
  issued_at,
  annulled_at,
  doctor:doctors(profile:profiles!doctors_id_fkey(full_name))
`;

const DETAIL_SELECT = `
  id,
  clinic_id,
  patient_id,
  doctor_id,
  document_type,
  form_data,
  issued_at,
  annulled_at,
  annulled_by,
  doctor:doctors(license_number, profile:profiles!doctors_id_fkey(full_name))
`;

// F-HCD-EXPORT.1: variante sin paginar de DETAIL_SELECT (incluye form_data,
// a diferencia de LIST_SELECT) para armar el export completo de la HCD sin
// loopear offset — un único documento no debería nunca superar unas pocas
// decenas de filas, así que traer todo de una vez es más simple y barato
// que paginar y no vale la pena migrar PAGE_SIZE/range() para este caso.
const FULL_SELECT = `
  id,
  document_type,
  form_data,
  issued_at,
  annulled_at,
  doctor:doctors(profile:profiles!doctors_id_fkey(full_name))
`;

function normalizeListRow(row) {
  return {
    id: row.id,
    document_type: row.document_type,
    issued_at: row.issued_at,
    annulled_at: row.annulled_at,
    firmante: row.doctor?.profile?.full_name ?? null,
  };
}

function normalizeDetail(row) {
  return {
    id: row.id,
    clinic_id: row.clinic_id,
    patient_id: row.patient_id,
    doctor_id: row.doctor_id,
    document_type: row.document_type,
    form_data: row.form_data,
    issued_at: row.issued_at,
    annulled_at: row.annulled_at,
    annulled_by: row.annulled_by,
    firmante: row.doctor?.profile?.full_name ?? null,
    matricula: row.doctor?.license_number ?? null,
  };
}

function normalizeFullRow(row) {
  return {
    id: row.id,
    document_type: row.document_type,
    form_data: row.form_data,
    issued_at: row.issued_at,
    annulled_at: row.annulled_at,
    firmante: row.doctor?.profile?.full_name ?? null,
  };
}

export const clinicalDocumentsService = {
  /** Lista documentos emitidos de un paciente, paginada (page size 20), más
   *  recientes primero. Retorna SIEMPRE { rows, total, hasMore } — nunca []
   *  silencioso en error (mismo contrato que labOrdersService). */
  async listByPatient({ patientId, clinicId, offset = 0 }) {
    if (!patientId || typeof patientId !== 'string') {
      throw new Error('clinicalDocumentsService.listByPatient: patientId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('clinicalDocumentsService.listByPatient: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }

    const from = offset;
    const to = offset + PAGE_SIZE - 1;

    const { data, error, count } = await supabase
      .from('clinical_documents')
      .select(LIST_SELECT, { count: 'exact' })
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .order('issued_at', { ascending: false })
      .range(from, to);

    if (error) {
      console.error('[clinicalDocumentsService.listByPatient]', error);
      throw error;
    }

    const rows = (data || []).map(normalizeListRow);
    const total = count ?? 0;
    return { rows, total, hasMore: offset + rows.length < total };
  },

  /** F-HCD-EXPORT.1: TODOS los documentos de un paciente sin paginar (incluye
   *  form_data), orden cronológico ASCENDENTE — para el export completo de
   *  la HCD (D6: siempre historial completo). No modifica el contrato de
   *  listByPatient (sigue paginado, más recientes primero, sin form_data). */
  async listAllByPatient({ patientId, clinicId }) {
    if (!patientId || typeof patientId !== 'string') {
      throw new Error('clinicalDocumentsService.listAllByPatient: patientId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('clinicalDocumentsService.listAllByPatient: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }

    const { data, error } = await supabase
      .from('clinical_documents')
      .select(FULL_SELECT)
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .order('issued_at', { ascending: true });

    if (error) {
      console.error('[clinicalDocumentsService.listAllByPatient]', error);
      throw error;
    }

    return (data || []).map(normalizeFullRow);
  },

  /** Detalle completo de un documento (incluye form_data) — para reimprimir
   *  el PDF o mostrar el detalle antes de anular. `.maybeSingle()` porque RLS
   *  puede bloquear la fila (0 filas no es excepcional, es "sin acceso"). */
  async getById({ documentId, clinicId }) {
    if (!documentId || typeof documentId !== 'string') {
      throw new Error('clinicalDocumentsService.getById: documentId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('clinicalDocumentsService.getById: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }

    const { data, error } = await supabase
      .from('clinical_documents')
      .select(DETAIL_SELECT)
      .eq('id', documentId)
      .eq('clinic_id', clinicId)
      .maybeSingle();

    if (error) {
      console.error('[clinicalDocumentsService.getById]', error);
      throw error;
    }
    if (!data) {
      throw new Error('El documento no existe o no pertenece a la clínica del usuario');
    }
    return normalizeDetail(data);
  },

  /** Emite un documento nuevo. `formData` se valida contra el schema del
   *  `documentType` (defense in depth — la UI ya validó lo mismo para mostrar
   *  errores de campo). clinic_id SIEMPRE explícito en el INSERT (regla del
   *  proyecto); la barrera real de autorización es la RLS de
   *  `clinical_documents` (INSERT solo MEDICO/OWNER del tenant, MEDICO
   *  restringido a doctor_id = auth.uid()). Registra DOCUMENT_ISSUED con
   *  metadata acotada a IDs + tipo, nunca form_data. */
  async create({ patientId, clinicId, doctorId, documentType, formData }) {
    if (!patientId || typeof patientId !== 'string') {
      throw new Error('clinicalDocumentsService.create: patientId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('clinicalDocumentsService.create: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }
    if (!doctorId || typeof doctorId !== 'string') {
      throw new Error('clinicalDocumentsService.create: doctorId debe ser string no vacío');
    }
    if (!DOCUMENT_TYPES.includes(documentType)) {
      throw new Error('clinicalDocumentsService.create: documentType inválido');
    }

    const parsedFormData = FORM_SCHEMA_BY_TYPE[documentType].parse(formData || {});

    const { data, error } = await supabase
      .from('clinical_documents')
      .insert({
        clinic_id: clinicId,
        patient_id: patientId,
        doctor_id: doctorId,
        document_type: documentType,
        form_data: parsedFormData,
      })
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('[clinicalDocumentsService.create]', error);
      throw error;
    }
    if (!data) {
      throw new Error('No se pudo emitir el documento (verificá permisos)');
    }

    logAuditEvent({
      clinic_id: clinicId,
      action: 'DOCUMENT_ISSUED',
      target_table: 'clinical_documents',
      target_id: data.id,
      metadata: { patient_id: patientId, document_id: data.id, document_type: documentType },
    });

    return data.id;
  },

  /** Anula un documento (inmutabilidad: nunca se edita ni se borra). Solo el
   *  autor puede anular (RLS UPDATE: doctor_id = auth.uid(), sin bypass de
   *  superadmin) y solo si todavía no estaba anulado (trigger DB). THROW si
   *  0 filas afectadas: puede ser "no soy el autor", "ya estaba anulado" o
   *  "no pertenece a la clínica" — el caller (UI) muestra un error genérico,
   *  sin distinguir la causa (no hay forma de diferenciarlas desde acá sin
   *  una query adicional, y no vale la pena la complejidad). Registra
   *  DOCUMENT_ANNULLED con metadata acotada a IDs + tipo.
   *
   *  HOTFIX-HCD-DOCS-1 (AUDIT-HCD-DOCS-1 #2): ya NO manda `annulled_by` —
   *  era forjable en un UPDATE directo a la API (cualquier profiles.id
   *  válido, no necesariamente auth.uid()). `annulled_at` se sigue mandando,
   *  pero solo como SEÑAL mínima para disparar el trigger ("UPDATE solo
   *  permitido para anular"); el valor real de ambos campos lo fuerza
   *  `enforce_clinical_document_immutability()` con auth.uid()/now(). */
  async annul({ documentId, clinicId, patientId, documentType }) {
    if (!documentId || typeof documentId !== 'string') {
      throw new Error('clinicalDocumentsService.annul: documentId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('clinicalDocumentsService.annul: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }

    const { data, error } = await supabase
      .from('clinical_documents')
      .update({ annulled_at: new Date().toISOString() })
      .eq('id', documentId)
      .eq('clinic_id', clinicId)
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('[clinicalDocumentsService.annul]', error);
      throw error;
    }
    if (!data) {
      const notAuthorError = new Error('No se pudo anular el documento: no sos el autor, ya fue anulado, o no pertenece a la clínica del usuario');
      notAuthorError.code = 'ANNUL_NO_ROWS_AFFECTED';
      throw notAuthorError;
    }

    logAuditEvent({
      clinic_id: clinicId,
      action: 'DOCUMENT_ANNULLED',
      target_table: 'clinical_documents',
      target_id: documentId,
      metadata: { patient_id: patientId, document_id: documentId, document_type: documentType },
    });
  },
};
