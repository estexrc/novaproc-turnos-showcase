import { supabase } from './supabase';

// F-COBERTURAS.6 — helpers de la puente doctor_health_insurances, compartidos
// entre Profesionales.jsx (ADMIN/OWNER gestiona cualquier médico) y
// Ajustes.jsx (OWNER gestiona su propia ficha). El sync pasa por la RPC
// transaccional sync_doctor_health_insurances (diff DELETE+INSERT server-side
// en una sola transacción, con guard de rol + integridad) — reemplaza el
// diff client-side de F-COBERTURAS.2, que hacía 2 round-trips PostgREST sin
// transacción (AUDIT-F-COBERTURAS-post §2.1). clinic_id ya no viaja desde el
// cliente: la RPC lo resuelve server-side vía get_staff_clinic_id(). Los
// errores NUNCA se tragan — se lanzan para que el catch del caller los
// toastee (patrón de la vista).

export async function fetchDoctorHealthInsuranceIds(doctorId) {
  const { data, error } = await supabase
    .from('doctor_health_insurances')
    .select('health_insurance_id')
    .eq('doctor_id', doctorId);
  if (error) throw error;
  return (data || []).map((row) => row.health_insurance_id);
}

export async function syncDoctorHealthInsurances(doctorId, healthInsuranceIds) {
  const { error } = await supabase.rpc('sync_doctor_health_insurances', {
    p_doctor_id: doctorId,
    p_health_insurance_ids: healthInsuranceIds,
  });
  if (error) throw error;
}
