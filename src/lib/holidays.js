import { supabase } from './supabase';

// F-AGENDA-CONTROL.4 — CRUD "Días no laborables" (Ajustes.jsx). Proyección
// explícita (nunca select('*')). clinic_id explícito en toda escritura (P2,
// defensa en profundidad — la RLS clinic_holidays_manage es la barrera real).
// DELETE físico (a diferencia de locations): nada referencia clinic_holidays
// por FK, no hay razón de negocio para "desactivar" un feriado en vez de
// borrarlo. Los errores nunca se tragan: se lanzan para que el catch del
// caller los toastee.

const HOLIDAY_FIELDS = 'id, clinic_id, holiday_date, reason, created_at';

// T-FAC-CLEANUP m3: la query base ya no es un select sin cota. `fromDate`
// (ISO "YYYY-MM-DD") acota a "desde esa fecha en adelante" — usado por
// Reservar.jsx, que solo necesita feriados futuros para el DatePicker/motor
// de slots. `limit` acota la cantidad de filas — usado por Ajustes.jsx, que
// lista TODOS los feriados (pasados incluidos, para gestión/baja) pero con
// un tope explícito en vez de un select ilimitado. Ambos params opcionales:
// sin ninguno, el comportamiento es idéntico al de antes de este fix.
export async function listClinicHolidays(clinicId, { fromDate, limit } = {}) {
  let query = supabase
    .from('clinic_holidays')
    .select(HOLIDAY_FIELDS)
    .eq('clinic_id', clinicId)
    .order('holiday_date', { ascending: true });
  if (fromDate) query = query.gte('holiday_date', fromDate);
  if (limit) query = query.limit(limit);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function createClinicHoliday({ clinic_id, holiday_date, reason }) {
  const { error } = await supabase
    .from('clinic_holidays')
    .insert({ clinic_id, holiday_date, reason });
  if (error) throw error;
}

export async function deleteClinicHoliday(id, clinicId) {
  const { error } = await supabase
    .from('clinic_holidays')
    .delete()
    .eq('id', id)
    .eq('clinic_id', clinicId);
  if (error) throw error;
}

// D9: turnos activos (status <> CANCELADO, mismo criterio que
// get_occupied_slots — BLOCKED y sobreturnos cuentan) de la clínica en una
// fecha, para advertir antes de declarar un feriado. Solo informa: no
// auto-cancela ni reprograma nada.
export async function countActiveAppointmentsOnDate(clinicId, holidayDate) {
  const { count, error } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('clinic_id', clinicId)
    .eq('appointment_date', holidayDate)
    .neq('status', 'CANCELADO');
  if (error) throw error;
  return count ?? 0;
}
