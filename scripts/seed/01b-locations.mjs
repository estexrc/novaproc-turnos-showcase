import { supabase, CLINICS, log } from './_shared.mjs'

// Mismo criterio del backfill de la migración FLOC.1: 1 location default por
// clínica (name = nombre de la clínica, address = clinics.address), pero acá
// para converger local/staging (D11) — el backfill de la migración corre
// sobre `clinics` vacía en el db reset (el seed corre después, Addendum 3
// §D3.7). Id determinístico derivado del id de la clínica (mismo sufijo
// numérico, prefijo propio) para que el upsert sea idempotente entre corridas.
function locationIdForClinic(clinicId) {
  const suffix = clinicId.split('-').pop()
  return `99999999-9999-9999-9999-${suffix}`
}

export async function seedLocations() {
  const { data: existing, error: fetchError } = await supabase
    .from('locations')
    .select('clinic_id')

  if (fetchError) throw fetchError

  const clinicsWithLocation = new Set((existing ?? []).map((l) => l.clinic_id))

  const rows = CLINICS
    .filter((c) => !clinicsWithLocation.has(c.id))
    .map((c) => ({
      id: locationIdForClinic(c.id),
      clinic_id: c.id,
      name: c.name,
      address: c.address ?? null,
      // D14 (FLOC.4b): el lugar default sembrado nace principal — mismo
      // criterio del backfill de la migración (el lugar creado para la
      // clínica es su is_default). Sin esto, cada clínica de seed quedaría
      // sin principal (0 es válido, pero rompería el smoke de D14/emails).
      is_default: true,
    }))

  if (rows.length === 0) {
    log('Locations: nada que sembrar (todas las clínicas ya tienen lugar default)')
    return
  }

  const { error } = await supabase
    .from('locations')
    .upsert(rows, { onConflict: 'id' })

  if (error) throw error
  log(`Locations: ${rows.length} upserted`)
}
