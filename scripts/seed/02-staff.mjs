import {
  supabase,
  STAFF_FROM_JSON,
  SUPERADMIN_FROM_JSON,
  STAFF_EXTRA_DATA,
  CLINIC_NAME_TO_UUID,
  TODAY_AR,
  log,
} from './_shared.mjs'

export async function seedStaff() {
  // --- Superadmin ---
  const sa = SUPERADMIN_FROM_JSON
  const saEmpty =
    !sa ||
    !sa.id || sa.id === '<COMPLETAR_AQUI>' || sa.id.trim() === '' ||
    !sa.email || sa.email === '<COMPLETAR_AQUI>' || sa.email.trim() === ''
  const saHasPassword =
    !saEmpty &&
    sa.password && sa.password !== '<COMPLETAR_AQUI>' && sa.password.trim() !== ''

  if (saEmpty) {
    console.log('[02-staff] superadmin omitido (bloque vacío o placeholders)')
  } else {
    if (saHasPassword) {
      // Bloque completo (T-STAGING-ENV.3): crear el auth user ANTES del
      // profile, mismo patrón e idempotencia que el loop de staff de abajo —
      // sin esto, un reset que borra auth.users deja al superadmin sin login.
      const { error: saAuthError } = await supabase.auth.admin.createUser({
        id: sa.id,
        email: sa.email,
        password: sa.password,
        email_confirm: true,
        user_metadata: { role: 'superadmin', full_name: sa.full_name },
      })

      if (saAuthError) {
        const msg = saAuthError.message?.toLowerCase() ?? ''
        if (!(msg.includes('already') || msg.includes('registered') || msg.includes('exists'))) {
          throw saAuthError
        }
      }
    }

    // Post-F-BUG9: email lo popula el trigger handle_new_user; no se parchea acá.
    const { error: saError } = await supabase
      .from('profiles')
      .upsert({ id: sa.id, user_id: sa.id, role: 'superadmin' }, { onConflict: 'id' })
    if (saError) throw saError

    if (saHasPassword) {
      log(`superadmin asegurado (auth + profile): ${sa.email}`)
    } else {
      log('superadmin: solo profile — sin password, no se crea auth user')
    }
  }

  let authNew = 0
  let authExisting = 0

  for (const entry of STAFF_FROM_JSON) {
    const uuid = entry.uuid
    const role = entry.rol
    const { full_name, email, password, specialty } = entry
    const clinic_id = CLINIC_NAME_TO_UUID[entry.clinic]
    const extras = STAFF_EXTRA_DATA[uuid]

    if (!extras) throw new Error(`[seed] STAFF_EXTRA_DATA falta para UUID ${uuid}`)
    if (!clinic_id) throw new Error(`[seed] CLINIC_NAME_TO_UUID no tiene "${entry.clinic}"`)

    // 1. Crear auth user con ID fijo
    const { error: authError } = await supabase.auth.admin.createUser({
      id: uuid,
      email,
      password,
      email_confirm: true,
      user_metadata: { role, full_name },
    })

    if (authError) {
      const msg = authError.message?.toLowerCase() ?? ''
      if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
        authExisting++
      } else {
        throw authError
      }
    } else {
      authNew++
    }

    // 2. UPSERT profiles — Post-F-BUG9: el trigger handle_new_user pobla
    //    id/full_name/email/role/user_id desde auth metadata. Este upsert
    //    completa campos restantes que el trigger no inserta (dni, phone,
    //    clinic_id, accepted_terms).
    const { error: profileError } = await supabase
      .from('profiles')
      .upsert(
        {
          id: uuid,
          user_id: uuid,
          full_name,
          role,
          dni: extras.dni,
          phone: extras.phone,
          clinic_id,
          accepted_terms: true,
        },
        { onConflict: 'id' }
      )
    if (profileError) throw profileError

    // 3. UPSERT doctors (MEDICO y OWNER)
    if (role === 'MEDICO' || role === 'OWNER') {
      const { error: docError } = await supabase
        .from('doctors')
        .upsert(
          {
            id: uuid,
            specialty,
            license_number: extras.matricula ?? null,
            shift_duration: 30,
            hourly_rate: 5000,
            clinic_id,
            reservation_max_days: extras.reservation_max_days ?? null,
          },
          { onConflict: 'id' }
        )
      if (docError) throw docError
    }

    // 4. UPSERT staff (ADMIN, OWNER, RECEPCIONISTA)
    if (role === 'ADMIN' || role === 'OWNER' || role === 'RECEPCIONISTA') {
      const { error: staffError } = await supabase
        .from('staff')
        .upsert(
          { id: uuid, role, clinic_id, hired_at: TODAY_AR },
          { onConflict: 'id' }
        )
      if (staffError) throw staffError
    }
  }

  log(
    `Staff: ${STAFF_FROM_JSON.length} procesados (${authNew} auth nuevos, ${authExisting} existentes)`
  )
}
