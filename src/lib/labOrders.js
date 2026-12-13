import { supabase } from './supabase';
import { labOrderCreateSchema, labResultsSaveSchema } from '../schemas/laboratorio.js';
import { parseLabValue } from './labValueParser.js';

const PAGE_SIZE = 20;
const EVOLUCION_LIMIT = 500;

// Embed: studies_and_results (cabecera genérica) -> lab_orders!inner (extensión
// 1:1, PK compartida) -> doctors (solicitante, FK lab_orders.doctor_id -> doctors.id,
// SIN ambigüedad — un solo FK) -> profiles!doctors_id_fkey (Bug #10: doctors tiene
// DOS FKs a profiles — doctors_id_fkey y doctors_sisa_verified_by_fkey — hint
// explícito siempre obligatorio) -> lab_order_items(id) (solo id: cuenta de
// determinaciones vía .length, sin depender de aggregate functions de PostgREST
// que requieren db-aggregates-enabled, no confirmado en este proyecto).
const ORDERS_SELECT = `
  id,
  study_date,
  lab_orders!inner(
    estado,
    origen_tipo,
    laboratorio_origen,
    doctor:doctors(profile:profiles!doctors_id_fkey(full_name)),
    lab_order_items(id)
  )
`;

// Detalle de una orden: mismo patrón de hint FK que ORDERS_SELECT (Bug #10),
// + completada_el (necesario para el header del detalle, no para el listado).
// Ítems en query SEPARADA (no embed): lab_order_items necesita su propio
// .order('nombre')/.limit(200), y supabase-js requiere pasarlos como modifier
// `{ referencedTable }` sobre el embed — combinado con el embed anidado
// doctor->profile (hint FK) ya en uso, agrega superficie de fragilidad sin
// beneficio real (la vista se abre una sola vez, no es un listado paginado
// donde el round-trip extra importe). Una query directa con sus propios
// .eq('clinic_id', ...) es además más explícita (mismo criterio de "defense
// in depth" que el resto del archivo) y no depende de que el nombre del
// embed coincida exactamente con el argumento de referencedTable.
const ORDER_DETAIL_SELECT = `
  id,
  study_date,
  patient_id,
  lab_orders!inner(
    estado,
    origen_tipo,
    laboratorio_origen,
    completada_el,
    doctor:doctors(license_number, profile:profiles!doctors_id_fkey(full_name))
  )
`;

// Embeds para F-LAB-EVOLUCION (.2): base lab_order_items -> lab_catalog (FK
// catalog_id, única, sin ambigüedad) -> lab_orders (FK order_id, única) ->
// studies_and_results (PK compartida con lab_orders.id, única FK — no aplica
// el caso de doble FK de doctors/profiles, Bug #10). Filtro anidado a 2
// niveles: PostgREST exige el PATH COMPLETO desde la tabla base
// ('lab_orders.studies_and_results.patient_id'), el nombre corto de la tabla
// embebida ('studies_and_results.patient_id') devuelve PGRST108 ("no es un
// recurso embebido") — verificado contra PostgREST local (curl read-only,
// ver docs/audits/AUDIT-F-LAB-EVOLUCION-as-is.md §c).
const EVOLUCION_CANDIDATES_SELECT = `
  catalog_id,
  valor,
  lab_catalog!inner(nombre, unidad_sugerida, es_cualitativo),
  lab_orders!inner(studies_and_results!inner(patient_id))
`;

const EVOLUCION_HISTORY_SELECT = `
  valor,
  unidad,
  lab_orders!inner(studies_and_results!inner(patient_id, study_date))
`;

function normalizeOrderDetail(header, items) {
  const order = header.lab_orders ?? {};
  return {
    id: header.id,
    study_date: header.study_date,
    patient_id: header.patient_id,
    estado: order.estado ?? null,
    origen_tipo: order.origen_tipo ?? null,
    laboratorio_origen: order.laboratorio_origen ?? null,
    completada_el: order.completada_el ?? null,
    solicitante: order.doctor?.profile?.full_name ?? null,
    matricula: order.doctor?.license_number ?? null,
    items: items || [],
  };
}

function normalizeOrderRow(row) {
  const order = row.lab_orders ?? {};
  const items = order.lab_order_items ?? [];
  return {
    id: row.id,
    study_date: row.study_date,
    estado: order.estado ?? null,
    origen_tipo: order.origen_tipo ?? null,
    laboratorio_origen: order.laboratorio_origen ?? null,
    solicitante: order.doctor?.profile?.full_name ?? null,
    itemsCount: items.length,
  };
}

export const labOrdersService = {
  /** Lista órdenes de laboratorio de un paciente, paginada (page size 20).
   *  Retorna SIEMPRE { rows, total, hasMore } — nunca [] silencioso en error. */
  async getOrdersByPatient({ patientId, clinicId, offset = 0 }) {
    if (!patientId || typeof patientId !== 'string') {
      throw new Error('labOrdersService.getOrdersByPatient: patientId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('labOrdersService.getOrdersByPatient: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }

    const from = offset;
    const to = offset + PAGE_SIZE - 1;

    const { data, error, count } = await supabase
      .from('studies_and_results')
      .select(ORDERS_SELECT, { count: 'exact' })
      .eq('patient_id', patientId)
      .eq('clinic_id', clinicId)
      .eq('study_type', 'LABORATORIO')
      .order('study_date', { ascending: false })
      .range(from, to);

    if (error) {
      console.error('[labOrdersService.getOrdersByPatient]', error);
      throw error;
    }

    const rows = (data || []).map(normalizeOrderRow);
    const total = count ?? 0;
    return { rows, total, hasMore: offset + rows.length < total };
  },

  /** Detalle de una orden (cabecera + extensión + ítems) para la vista de carga de
   *  resultados. `.maybeSingle()` porque RLS puede bloquear la fila (0 filas no es
   *  un caso excepcional acá — orden de otro tenant/rol sin acceso). */
  async getOrderById({ orderId, clinicId }) {
    if (!orderId || typeof orderId !== 'string') {
      throw new Error('labOrdersService.getOrderById: orderId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('labOrdersService.getOrderById: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }

    const { data: header, error: headerError } = await supabase
      .from('studies_and_results')
      .select(ORDER_DETAIL_SELECT)
      .eq('id', orderId)
      .eq('clinic_id', clinicId)
      .eq('study_type', 'LABORATORIO')
      .maybeSingle();

    if (headerError) {
      console.error('[labOrdersService.getOrderById]', headerError);
      throw headerError;
    }
    if (!header) {
      throw new Error('La orden no existe o no pertenece a la clínica del usuario');
    }

    const { data: items, error: itemsError } = await supabase
      .from('lab_order_items')
      .select('id, nombre, unidad, valor, catalog_id, nombre_libre')
      .eq('order_id', orderId)
      .eq('clinic_id', clinicId)
      .order('nombre', { ascending: true })
      .limit(200);

    if (itemsError) {
      console.error('[labOrdersService.getOrderById]', itemsError);
      throw itemsError;
    }

    return normalizeOrderDetail(header, items);
  },

  /** Datos de la clínica (nombre real para el membrete del PDF) por id.
   *  Columnas explícitas — nunca select('*'). THROW en error; 0 filas retorna null. */
  async getClinicById({ clinicId }) {
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('labOrdersService.getClinicById: clinicId debe ser string no vacío');
    }

    const { data, error } = await supabase
      .from('clinics')
      .select('id, name, logo_url, brand_color')
      .eq('id', clinicId)
      .maybeSingle();

    if (error) {
      console.error('[labOrdersService.getClinicById]', error);
      throw error;
    }
    return data;
  },

  /** Catálogo de determinaciones activas, agrupable por categoría (F-LAB-ORDERS.2,
   *  vacío hasta esa tarjeta — el fallback de texto libre cubre ese hueco). */
  async getCatalog() {
    const { data, error } = await supabase
      .from('lab_catalog')
      .select('id, nombre, unidad_sugerida, categoria, es_cualitativo')
      .eq('activo', true)
      .order('categoria', { ascending: true })
      .order('nombre', { ascending: true });

    if (error) {
      console.error('[labOrdersService.getCatalog]', error);
      throw error;
    }
    return data || [];
  },

  /** Crea una orden (cabecera + extensión + N ítems) vía la RPC transaccional
   *  crear_orden_lab. Valida `payload` (sin patientId) con labOrderCreateSchema
   *  antes de llamar — defense in depth, la UI ya validó lo mismo para mostrar
   *  errores de campo. clinic_id lo deriva la RPC server-side, nunca viaja acá. */
  async crearOrden(payload) {
    const { patientId, ...formData } = payload || {};
    if (!patientId || typeof patientId !== 'string') {
      throw new Error('labOrdersService.crearOrden: patientId debe ser string no vacío');
    }

    const parsed = labOrderCreateSchema.parse(formData);

    const { data, error } = await supabase.rpc('crear_orden_lab', {
      p_patient_id: patientId,
      p_origen_tipo: parsed.origen_tipo,
      p_doctor_id: parsed.doctor_id,
      p_laboratorio_origen: parsed.laboratorio_origen,
      p_study_date: parsed.study_date,
      p_items: parsed.items.map((item) => ({
        catalog_id: item.catalog_id ?? null,
        nombre_libre: item.nombre_libre ?? null,
      })),
    });

    if (error) {
      console.error('[labOrdersService.crearOrden]', error);
      throw error;
    }
    return data;
  },

  /** Guarda valores de resultados (parcial o con flip a COMPLETA) vía la RPC
   *  transaccional guardar_resultados_lab. Valida `payload` (sin orderId) con
   *  labResultsSaveSchema antes de llamar — mismo criterio de defense in depth
   *  que crearOrden. THROW en error: sin éxito falso, el caller (UI) decide
   *  cómo mostrarlo sin tocar los drafts del form. */
  async guardarResultados(payload) {
    const { orderId, ...formData } = payload || {};
    if (!orderId || typeof orderId !== 'string') {
      throw new Error('labOrdersService.guardarResultados: orderId debe ser string no vacío');
    }

    const parsed = labResultsSaveSchema.parse(formData);

    const { data, error } = await supabase.rpc('guardar_resultados_lab', {
      p_order_id: orderId,
      p_items: parsed.items.map((item) => ({ id: item.id, valor: item.valor })),
      p_marcar_completa: parsed.marcar_completa,
      p_completada_el: parsed.completada_el,
      p_laboratorio_origen: parsed.laboratorio_origen,
    });

    if (error) {
      console.error('[labOrdersService.guardarResultados]', error);
      throw error;
    }
    return data;
  },

  /** Determinaciones graficables de un paciente (F-LAB-EVOLUCION.2, D8):
   *  pre-filtro barato en SQL (catalog-backed, numéricas, valor no vacío) +
   *  criterio final "≥2 parseables" en JS con el mismo parser que
   *  getResultHistory, para no duplicar la lógica de parseo en dos lenguajes. */
  async getDeterminacionesGraficables(patientId, clinicId) {
    if (!patientId || typeof patientId !== 'string') {
      throw new Error('labOrdersService.getDeterminacionesGraficables: patientId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('labOrdersService.getDeterminacionesGraficables: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }

    const { data, error } = await supabase
      .from('lab_order_items')
      .select(EVOLUCION_CANDIDATES_SELECT)
      .eq('clinic_id', clinicId)
      .not('catalog_id', 'is', null)
      .eq('lab_catalog.es_cualitativo', false)
      .not('valor', 'is', null)
      .eq('lab_orders.studies_and_results.patient_id', patientId)
      .limit(EVOLUCION_LIMIT);

    if (error) {
      console.error('[labOrdersService.getDeterminacionesGraficables]', error);
      throw error;
    }

    const groups = new Map();
    for (const row of data || []) {
      const catalogId = row.catalog_id;
      if (!groups.has(catalogId)) {
        const catalog = row.lab_catalog ?? {};
        groups.set(catalogId, {
          catalog_id: catalogId,
          nombre: catalog.nombre ?? null,
          unidad_sugerida: catalog.unidad_sugerida ?? null,
          puntos: 0,
        });
      }
      if (parseLabValue(row.valor) !== null) {
        groups.get(catalogId).puntos += 1;
      }
    }

    return Array.from(groups.values())
      .filter((g) => g.puntos >= 2)
      .sort((a, b) => (a.nombre ?? '').localeCompare(b.nombre ?? ''));
  },

  /** Serie histórica (valor vs fecha) de una determinación de un paciente
   *  (F-LAB-EVOLUCION.2/.3). Retorna { points, omitidos }: points descarta
   *  valores no parseables (mismo criterio que getDeterminacionesGraficables,
   *  para que selector y gráfico coincidan) y ordena ASC por el string ISO de
   *  study_date (columna DATE — PROHIBIDO new Date()/toISOString() de
   *  negocio, el string ISO ya ordena lexicográficamente igual que
   *  cronológicamente); omitidos cuenta las filas con valor no vacío que
   *  parseLabValue descartó (para el aviso de "N no numérico(s) omitido(s)"
   *  en la UI). */
  async getResultHistory(patientId, clinicId, catalogId) {
    if (!patientId || typeof patientId !== 'string') {
      throw new Error('labOrdersService.getResultHistory: patientId debe ser string no vacío');
    }
    if (!clinicId || typeof clinicId !== 'string') {
      throw new Error('labOrdersService.getResultHistory: clinicId debe ser string no vacío (defense in depth, no depender solo de RLS)');
    }
    if (!catalogId || typeof catalogId !== 'string') {
      throw new Error('labOrdersService.getResultHistory: catalogId debe ser string no vacío');
    }

    const { data, error } = await supabase
      .from('lab_order_items')
      .select(EVOLUCION_HISTORY_SELECT)
      .eq('clinic_id', clinicId)
      .eq('catalog_id', catalogId)
      .eq('lab_orders.studies_and_results.patient_id', patientId)
      .limit(EVOLUCION_LIMIT);

    if (error) {
      console.error('[labOrdersService.getResultHistory]', error);
      throw error;
    }

    const points = [];
    let omitidos = 0;
    for (const row of data || []) {
      const value = parseLabValue(row.valor);
      if (value === null) {
        if (String(row.valor ?? '').trim() !== '') omitidos += 1;
        continue;
      }
      const studyDate = row.lab_orders?.studies_and_results?.study_date ?? null;
      points.push({ value, study_date: studyDate, unidad: row.unidad ?? null });
    }

    points.sort((a, b) => a.study_date.localeCompare(b.study_date));
    return { points, omitidos };
  },
};
