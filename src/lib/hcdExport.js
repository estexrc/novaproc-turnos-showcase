import { supabase } from './supabase';
import { patientService } from './patientService';
import { clinicalDocumentsService } from './clinicalDocuments';
import { consultationsService } from './consultations';

// F-HCD-EXPORT.1, D1: secciones incluidas en el PDF completo. EXCLUYE
// medical_records y active_medications (legacy sin uso en el frontend hoy,
// AUDIT-F-HCD-EXPORT-as-is.md §1). Constante compartida con el caller (UI)
// para la metadata 'sections' del evento de auditoría (D7) — nunca contenido
// clínico, solo nombres de sección.
export const HCD_EXPORT_SECTIONS = [
  'antecedentes',
  'consultas',
  'medicacion',
  'estudios',
  'nutricion',
  'documentos',
];

// Timeline de consultas del paciente ancladas en appointments (mismo patrón
// que fetchConsultasPrevias/isHiddenByRestriction en HistoriaClinica.jsx):
// un ATENDIDO sin fila embebida en `consultations` significa que la RLS la
// ocultó (is_private=true, autor distinto de quien exporta) — Bug invariante
// documentado ahí mismo (ATENDIDO siempre tiene fila en consultations).
const TIMELINE_SELECT = `
  id,
  appointment_date,
  doctor_id,
  doctor:doctor_id(profile:profiles!doctors_id_fkey(full_name)),
  consultations!consultations_appointment_id_fkey(
    id,
    doctor_id,
    is_private,
    height,
    weight,
    bmi,
    blood_pressure,
    heart_rate,
    temperature,
    oxygen_saturation,
    reason_for_visit,
    evolution_notes,
    created_at
  )
`;

// studies_and_results (cabecera, TODOS los study_type) con lab_orders +
// lab_order_items embebidos en una sola query (mata el N+1 — D del audit
// §4.1). lab_orders es una extensión 1:1 (PK compartida con
// studies_and_results, Bug #10-like: hint FK explícito para el sub-embed
// doctor->profiles, doctors tiene 2 FKs a profiles). Sin `!inner`: los
// estudios IMAGEN/OTRO no tienen fila en lab_orders y deben seguir
// apareciendo (lab_orders = null), a diferencia de labOrdersService que
// filtra study_type='LABORATORIO' con `!inner`.
const STUDIES_SELECT = `
  id,
  study_type,
  study_date,
  results_notes,
  lab_orders(
    estado,
    origen_tipo,
    laboratorio_origen,
    completada_el,
    doctor:doctors(profile:profiles!doctors_id_fkey(full_name)),
    lab_order_items(id, nombre, unidad, valor)
  )
`;

function normalizeTimelineRow(row) {
  const consulta = row.consultations?.[0];
  const doctorName = row.doctor?.profile?.full_name ?? null;

  if (!consulta) {
    // Oculta por RLS (restringida, quien exporta no es el autor) — D2:
    // placeholder explícito, nunca se omite en silencio. Reusa el patrón
    // existente de consultationsService.buildPlaceholder con un shim (no hay
    // fila de consultations real: RLS ni siquiera la devolvió).
    return consultationsService.buildPlaceholder(
      { id: null, created_at: row.appointment_date, doctor_id: row.doctor_id },
      { full_name: doctorName }
    );
  }

  return {
    id: consulta.id,
    appointment_date: row.appointment_date,
    doctor_id: consulta.doctor_id,
    doctor_name: doctorName,
    reason_for_visit: consulta.reason_for_visit,
    evolution_notes: consulta.evolution_notes,
    height: consulta.height,
    weight: consulta.weight,
    bmi: consulta.bmi,
    blood_pressure: consulta.blood_pressure,
    heart_rate: consulta.heart_rate,
    temperature: consulta.temperature,
    oxygen_saturation: consulta.oxygen_saturation,
    is_restricted: false,
  };
}

function normalizeStudyRow(row) {
  const order = row.lab_orders ?? null;
  return {
    id: row.id,
    study_type: row.study_type,
    study_date: row.study_date,
    results_notes: row.results_notes,
    lab_order: order
      ? {
        estado: order.estado,
        origen_tipo: order.origen_tipo,
        laboratorio_origen: order.laboratorio_origen,
        completada_el: order.completada_el,
        solicitante: order.doctor?.profile?.full_name ?? null,
        items: (order.lab_order_items ?? []).map((item) => ({
          id: item.id,
          nombre: item.nombre,
          unidad: item.unidad,
          valor: item.valor,
        })),
      }
      : null,
  };
}

/**
 * F-HCD-EXPORT.1: arma la Historia Clínica Digital completa de un paciente
 * (D1: patient_backgrounds, consultations, medications, studies_and_results
 * con lab_orders/lab_order_items, nutrition_measurements, clinical_documents
 * — EXCLUYE medical_records y active_medications, legacy sin uso hoy) para
 * el export a PDF. D6: siempre el historial completo, sin filtro de fechas.
 * D3: solo staff (MEDICO/OWNER) — sin self-service de paciente, sin RPC ni
 * policies nuevas de SELECT (la barrera real sigue siendo la RLS vigente).
 *
 * Todas las secciones se piden en paralelo (Promise.all) — D4 del audit:
 * evita el N round-trips secuenciales que tendría reusar los fetches uno
 * por uno como hace HistoriaClinica.jsx hoy.
 *
 * @param {object} params
 * @param {string} params.patientId
 * @param {string} params.clinicId
 */
export async function fetchFullHCD({ patientId, clinicId }) {
  if (!patientId || typeof patientId !== 'string') {
    throw new Error('fetchFullHCD: patientId debe ser string no vacío');
  }
  if (!clinicId || typeof clinicId !== 'string') {
    throw new Error('fetchFullHCD: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
  }

  const [
    header,
    backgroundsResult,
    timelineResult,
    medicationsResult,
    nutritionResult,
    studiesResult,
    documents,
  ] = await Promise.all([
    patientService.getById(patientId, clinicId),

    supabase
      .from('patient_backgrounds')
      .select('personal_illnesses, surgeries, hospitalizations, allergies, chronic_meds, family_history, habits_smoking, habits_alcohol, habits_physical, habits_diet')
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .maybeSingle(),

    supabase
      .from('appointments')
      .select(TIMELINE_SELECT)
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .eq('status', 'ATENDIDO')
      .order('appointment_date', { ascending: true }),

    supabase
      .from('medications')
      .select('id, medication_name, dosage, frequency, route, status, start_date, end_date, suspend_reason, notes')
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .order('start_date', { ascending: true }),

    supabase
      .from('nutrition_measurements')
      .select('id, peso_kg, talla_cm, imc, masa_muscular_kg, masa_grasa_kg, grasa_corporal_pct, circ_cintura_cm, circ_cadera_cm, circ_brazo_cm, notas, created_at')
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .order('created_at', { ascending: true }),

    supabase
      .from('studies_and_results')
      .select(STUDIES_SELECT)
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .order('study_date', { ascending: true }),

    clinicalDocumentsService.listAllByPatient({ patientId, clinicId }),
  ]);

  if (backgroundsResult.error) {
    console.error('[fetchFullHCD] patient_backgrounds', backgroundsResult.error);
    throw backgroundsResult.error;
  }
  if (timelineResult.error) {
    console.error('[fetchFullHCD] appointments/consultations', timelineResult.error);
    throw timelineResult.error;
  }
  if (medicationsResult.error) {
    console.error('[fetchFullHCD] medications', medicationsResult.error);
    throw medicationsResult.error;
  }
  if (nutritionResult.error) {
    console.error('[fetchFullHCD] nutrition_measurements', nutritionResult.error);
    throw nutritionResult.error;
  }
  if (studiesResult.error) {
    console.error('[fetchFullHCD] studies_and_results', studiesResult.error);
    throw studiesResult.error;
  }

  const timeline = (timelineResult.data || []).map(normalizeTimelineRow);
  const consultations = timeline.filter((row) => !row.is_restricted);
  const restrictedPlaceholders = timeline.filter((row) => row.is_restricted);
  const studies = (studiesResult.data || []).map(normalizeStudyRow);

  const recordCounts = {
    backgrounds: backgroundsResult.data ? 1 : 0,
    consultations: consultations.length,
    restrictedPlaceholders: restrictedPlaceholders.length,
    medications: (medicationsResult.data || []).length,
    nutrition: (nutritionResult.data || []).length,
    studies: studies.length,
    documents: documents.length,
  };

  return {
    header,
    backgrounds: backgroundsResult.data,
    consultations,
    restrictedPlaceholders,
    medications: medicationsResult.data || [],
    nutrition: nutritionResult.data || [],
    studies,
    documents,
    recordCounts,
  };
}
