import { supabase } from './supabase';

// FLOC.2 — CRUD "Lugares de Atención" (Ajustes.jsx). Proyección explícita
// (nunca select('*')). clinic_id explícito en toda escritura (P2, defensa en
// profundidad — la RLS locations_manage es la barrera real). Sin DELETE
// físico: la FK de schedules/appointments a locations es ON DELETE RESTRICT
// (molde F-BUG11) — la UI solo ofrece is_active=false. Los errores nunca se
// tragan: se lanzan para que el catch del caller los toastee.
//
// FLOC.4b (D14): `is_default` — lugar principal de la clínica, a lo sumo uno
// (índice único parcial en la migración). Fuente del fallback que antes era
// "el primer lugar activo" (orden arbitrario).

const LOCATION_FIELDS = 'id, name, address, is_active, is_default, created_at';

function normalizeAddress(address) {
  if (typeof address !== 'string') return address ?? null;
  const trimmed = address.trim();
  return trimmed === '' ? null : trimmed;
}

export async function listLocations(clinicId) {
  const { data, error } = await supabase
    .from('locations')
    .select(LOCATION_FIELDS)
    .eq('clinic_id', clinicId)
    .order('is_default', { ascending: false })
    .order('is_active', { ascending: false })
    .order('name', { ascending: true });
  if (error) throw error;
  return data;
}

export async function createLocation({ clinic_id, name, address }) {
  const { error } = await supabase
    .from('locations')
    .insert({ clinic_id, name, address: normalizeAddress(address) });
  if (error) throw error;
}

export async function updateLocation(id, { name, address }, clinicId) {
  const { error } = await supabase
    .from('locations')
    .update({ name, address: normalizeAddress(address) })
    .eq('id', id)
    .eq('clinic_id', clinicId);
  if (error) throw error;
}

export async function setLocationActive(id, isActive, clinicId) {
  // D14: un lugar inactivo nunca es el principal (CHECK
  // locations_default_requires_active en la migración). Al desactivar, se
  // limpia is_default en la MISMA UPDATE — si el lugar era el principal, la
  // clínica queda sin principal (NULL, estado válido — D1/D14 ya aceptan
  // "sin principal → NULL, no inventar otro criterio") hasta que un
  // ADMIN/OWNER marque otro. No se auto-promueve ningún otro lugar. Si no
  // era el principal, el `is_default: false` es un no-op idempotente.
  const patch = isActive ? { is_active: true } : { is_active: false, is_default: false };
  const { error } = await supabase
    .from('locations')
    .update(patch)
    .eq('id', id)
    .eq('clinic_id', clinicId);
  if (error) throw error;
}

// D14: cambio atómico de principal (limpiar el anterior + setear el nuevo
// en una sola transacción) — dos UPDATE sueltos desde el cliente podrían
// dejar a la clínica sin principal si el segundo falla a mitad de camino.
// RPC set_default_location() en la migración FLOC.4b. clinicId viaja como
// defensa en profundidad (equivalente al doble .eq id/clinic_id del resto
// de este archivo); la barrera real es get_staff_clinic_id() server-side.
export async function setDefaultLocation(id, clinicId) {
  const { error } = await supabase.rpc('set_default_location', {
    p_location_id: id,
    p_clinic_id: clinicId,
  });
  if (error) throw error;
}
