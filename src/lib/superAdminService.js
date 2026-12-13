import { supabase } from './supabase';

/**
 * Capa de datos del Panel SuperAdmin (F05.2 — cierra H-02).
 *
 * La vista del superadmin es CROSS-TENANT INTENCIONAL (`is_superadmin()`):
 * el aislamiento lo da la policy de SA del lado servidor, NO un `.eq('clinic_id')`.
 * Por eso estas queries NO fuerzan `clinic_id`. El `clinicId` de `getStaffProfiles`
 * es el filtro OPCIONAL del panel (el `selectedClinicId` actual), no un scoping de
 * seguridad. (Excepción legítima al check de aislamiento; ver F05 §4.5.)
 *
 * Paginación: replica el patrón de `patientService.getByClinic`
 * (`.range()` + `{ count: 'exact' }`, retorno SIEMPRE `{ rows, total }`).
 *
 * NOTA (follow-up F05.3): los `select` usan `'*'` por compatibilidad con los flujos
 * de alta/edición/reasignación existentes (que esperan la fila completa). La reducción
 * de columnas (enumerar solo lo que rinde cada vista, evitar arrastrar branding/
 * sender_email) queda como follow-up — NO es el scope de esta tarjeta.
 */

// Sanitiza el término para no romper la sintaxis del `.or()` de PostgREST
// (la coma separa condiciones, los paréntesis agrupan, `*` es wildcard). Limitación:
// tras sanitizar no se puede buscar literalmente por esos caracteres. (Mismo criterio
// que patientService.getByClinic.)
function sanitizeOrTerm(search) {
  const term = typeof search === 'string' ? search.trim() : '';
  if (!term) return '';
  return term.replace(/[,()*]/g, '');
}

function applyRange(query, page, pageSize) {
  if (Number.isInteger(page) && Number.isInteger(pageSize)) {
    return query.range(page * pageSize, (page + 1) * pageSize - 1);
  }
  return query;
}

export const superAdminService = {
  /** Clínicas paginadas para el LISTADO (columna izquierda del panel).
   *  Búsqueda server-side por `name` (ilike). Ordenadas por `name`.
   *  Retorno SIEMPRE `{ rows, total }`. */
  async getClinics({ page, pageSize, search } = {}) {
    let query = supabase
      .from('clinics')
      .select('*', { count: 'exact' });

    const safe = sanitizeOrTerm(search);
    if (safe) {
      query = query.ilike('name', `%${safe}%`);
    }

    query = query.order('name', { ascending: true });
    query = applyRange(query, page, pageSize);

    const { data, error, count } = await query;
    if (error) {
      console.error('[superAdminService.getClinics]', error);
      return { rows: [], total: 0 };
    }
    return { rows: data || [], total: count ?? 0 };
  },

  /** Lista COMPLETA (lite: `id, name`) de clínicas para los SELECTORES de alta/
   *  reasignación y para resolver el nombre de la clínica seleccionada.
   *
   *  Es deliberadamente NO paginada: los dropdowns de asignación necesitan TODAS las
   *  clínicas asignables, no la página visible del listado. Está acotada por la
   *  cantidad de clínicas del SaaS (decenas, no es el vector de H-02 — ese era el
   *  fetch de `profiles` cross-tenant). Unificar este selector con un async-search
   *  queda para F05.3. */
  async getAllClinics() {
    const { data, error } = await supabase
      .from('clinics')
      .select('id, name')
      .order('name', { ascending: true });

    if (error) {
      console.error('[superAdminService.getAllClinics]', error);
      return [];
    }
    return data || [];
  },

  /** Perfiles (staff) paginados. SIEMPRE `.neq('role','superadmin')`.
   *  - `clinicId`: filtro OPCIONAL del panel (el `selectedClinicId` actual), NO scoping
   *               de seguridad (la vista SA es cross-tenant intencional).
   *  - `roles`:   filtro OPCIONAL por rol (`.in`). El panel lo usa para preservar la
   *               vista "Personal Administrativo" (ADMIN/OWNER) sin traer pacientes/
   *               médicos de la clínica; sin él, devuelve todo lo no-superadmin.
   *  - `search`:  server-side por `full_name`/`email` (ilike, sanitizado).
   *  Ordenados por `full_name`. Retorno SIEMPRE `{ rows, total }`. */
  async getStaffProfiles({ page, pageSize, search, clinicId, roles } = {}) {
    let query = supabase
      .from('profiles')
      .select('*', { count: 'exact' })
      .neq('role', 'superadmin');

    if (Array.isArray(roles) && roles.length > 0) {
      query = query.in('role', roles);
    }
    if (clinicId) {
      query = query.eq('clinic_id', clinicId);
    }

    const safe = sanitizeOrTerm(search);
    if (safe) {
      query = query.or(`full_name.ilike.%${safe}%,email.ilike.%${safe}%`);
    }

    query = query.order('full_name', { ascending: true });
    query = applyRange(query, page, pageSize);

    const { data, error, count } = await query;
    if (error) {
      console.error('[superAdminService.getStaffProfiles]', error);
      return { rows: [], total: 0 };
    }
    return { rows: data || [], total: count ?? 0 };
  },
};
