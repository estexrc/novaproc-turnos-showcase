import { supabase } from './supabase';

const PROFILE_FIELDS = new Set([
  'full_name', 'email', 'dni', 'phone', 'address', 'birth_date',
  'avatar_url', 'biological_sex', 'gender', 'health_insurance_id',
]);

const PATIENT_FIELDS = new Set([
  'nhc', 'emergency_contact', 'obra_social', 'numero_afiliado',
  'plan_obra_social', 'ocupacion',
]);

function flattenPatient(raw) {
  if (raw == null) return null;
  const { patients, ...core } = raw;
  if (patients == null) return core;
  const { id: _id, clinic_id: _clinic_id, created_at: _created_at, updated_at: _updated_at, ...patientRest } = patients;
  return { ...core, ...patientRest };
}

export const patientService = {
  /** Lee un paciente por id + clinicId (defense in depth, cierra H-04). */
  async getById(id, clinicId) {
    if (!id || typeof id !== 'string') {
      throw new Error('patientService.getById: id debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('patientService.getById: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }
    const { data, error } = await supabase
      .from('profiles')
      .select('*, patients(*)')
      .eq('id', id)
      .eq('clinic_id', clinicId)
      .eq('role', 'PACIENTE')
      .maybeSingle();

    if (error) {
      console.error('[patientService.getById]', error);
      throw error;
    }
    // data === null SIN error = 0 filas (no encontrado / RLS): null legítimo, no es error.
    return flattenPatient(data);
  },

  /** Retorna pacientes de una clínica como objetos planos.
   *  Paginación opcional: si se pasan { page, pageSize } se acota con .range();
   *  si no, devuelve el padrón completo (compat con la UX actual).
   *  Búsqueda opcional: `search` filtra server-side por full_name o dni (ilike).
   *  count: 'exact' refleja el set FILTRADO (para "Página X de Y").
   *  Retorno SIEMPRE: { rows, total }. */
  async getByClinic(clinicId, { page, pageSize, search } = {}) {
    let query = supabase
      .from('profiles')
      .select('*, patients(*)', { count: 'exact' })
      .eq('clinic_id', clinicId)
      .eq('role', 'PACIENTE');

    const term = typeof search === 'string' ? search.trim() : '';
    if (term) {
      // Sanitizar: quitar caracteres que rompen la sintaxis del .or() de PostgREST
      // (coma separa condiciones, paréntesis agrupan, * es wildcard). Limitación:
      // tras sanitizar no se puede buscar literalmente por esos caracteres.
      const safe = term.replace(/[,()*]/g, '');
      if (safe) {
        query = query.or(`full_name.ilike.%${safe}%,dni.ilike.%${safe}%`);
      }
    }

    query = query.order('full_name');

    if (Number.isInteger(page) && Number.isInteger(pageSize)) {
      query = query.range(page * pageSize, (page + 1) * pageSize - 1);
    }

    const { data, error, count } = await query;

    if (error) {
      console.error('[patientService.getByClinic]', error);
      throw error;
    }
    return { rows: (data || []).map(flattenPatient), total: count ?? 0 };
  },

  /** Actualiza un paciente repartiendo el patch entre profiles/patients,
   *  filtrando por clinicId (defense in depth, cierra H-04). */
  async update(id, clinicId, patch) {
    if (!id || typeof id !== 'string') throw new Error('patientService.update: id debe ser string no vacío');
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('patientService.update: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('patientService.update: patch debe ser un objeto');

    const profilePatch = {};
    const patientPatch = {};
    const ignored = [];

    for (const key of Object.keys(patch)) {
      if (PROFILE_FIELDS.has(key)) profilePatch[key] = patch[key];
      else if (PATIENT_FIELDS.has(key)) patientPatch[key] = patch[key];
      else ignored.push(key);
    }

    if (import.meta.env.DEV && ignored.length > 0) {
      console.warn('[patientService.update] Campos ignorados:', ignored);
    }

    if (Object.keys(profilePatch).length > 0) {
      const { error } = await supabase.from('profiles').update(profilePatch).eq('id', id).eq('clinic_id', clinicId);
      if (error) throw error;
    }

    if (Object.keys(patientPatch).length > 0) {
      const { error } = await supabase.from('patients').update(patientPatch).eq('id', id).eq('clinic_id', clinicId);
      if (error) throw error;
    }

    return {
      profileUpdated: Object.keys(profilePatch).length > 0,
      patientUpdated: Object.keys(patientPatch).length > 0,
    };
  },
};
