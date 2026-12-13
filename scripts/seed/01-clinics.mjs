import { supabase, CLINICS, log } from './_shared.mjs'

export async function seedClinics() {
  const { error } = await supabase
    .from('clinics')
    .upsert(CLINICS, { onConflict: 'id' })

  if (error) throw error
  log(`Clinics: ${CLINICS.length} upserted`)
}
