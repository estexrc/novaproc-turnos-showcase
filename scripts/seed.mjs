#!/usr/bin/env node
import { execSync } from 'node:child_process'
import { loadCreds, assertCreds, getDbConnectionString, log } from './seed/_shared.mjs'
import { seedClinics } from './seed/01-clinics.mjs'
import { seedLocations } from './seed/01b-locations.mjs'
import { seedClinicHolidays } from './seed/01c-clinic-holidays.mjs'
import { seedStaff } from './seed/02-staff.mjs'
import { seedPatients } from './seed/03-patients.mjs'
import { seedSchedules } from './seed/04-schedules.mjs'
import { seedAppointments } from './seed/05-appointments.mjs'
import { seedClinical } from './seed/06-clinical.mjs'

const LOCAL_PG = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

function psql(sql, connectionString) {
  try {
    execSync(`psql "${connectionString}" -c "${sql.replace(/"/g, '\\"')}"`, { stdio: 'pipe' })
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString().trim() : ''
    throw new Error(`[psql] falló (SQL: ${sql}, exit ${err.status}): ${stderr}`)
  }
}

async function main() {
  const args = process.argv.slice(2)
  let env = 'local'
  const envIdx = args.findIndex(a => a === '--env' || a.startsWith('--env='))
  if (envIdx !== -1) {
    env = args[envIdx].startsWith('--env=')
      ? args[envIdx].slice('--env='.length)
      : args[envIdx + 1]
  }
  if (env !== 'local' && env !== 'prod' && env !== 'staging') {
    console.error(`[seed] Env inválido: usar local, staging o prod`)
    process.exit(1)
  }

  loadCreds(env)
  assertCreds()
  // Fail-fast (T-STAGING-ENV.1): resolvemos la connection string del paso psql
  // ANTES de mutar nada. local usa la de siempre; staging/prod usan
  // db_connection_string del JSON de credenciales.
  const pgConnectionString = env === 'local' ? LOCAL_PG : getDbConnectionString(env)
  log('Iniciando seed...')
  await seedClinics()
  await seedLocations()
  await seedClinicHolidays()
  await seedStaff()
  await seedPatients()
  await seedSchedules()
  // F-BUG7: la barrera de fecha es el trigger trg_appointment_date_not_past
  // (ya no la CHECK). Lo desactivamos para insertar turnos históricos y lo
  // re-activamos SIEMPRE en el finally, incluso si el insert falla.
  log('Deshabilitando trigger de fecha para seed histórico...')
  psql('ALTER TABLE appointments DISABLE TRIGGER trg_appointment_date_not_past', pgConnectionString)
  try {
    await seedAppointments()
  } finally {
    psql('ALTER TABLE appointments ENABLE TRIGGER trg_appointment_date_not_past', pgConnectionString)
    log('Trigger de fecha re-habilitado.')
  }
  await seedClinical()
  log('✅ Seed completado')
}

main().catch(err => {
  console.error('[seed] FAILED:', err)
  process.exit(1)
})
