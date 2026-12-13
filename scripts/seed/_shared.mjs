import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

let creds

export let supabase
export let DOMAIN
export let DEFAULT_PASSWORD
export let STAFF_FROM_JSON
export let PATIENTS_WITH_AUTH
export let SUPERADMIN_FROM_JSON

export function loadCreds(env) {
  const filename = env === 'prod'
    ? 'seed-credentials.prod.json'
    : env === 'staging'
      ? 'seed-credentials.staging.json'
      : 'seed-credentials.json'
  const credPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../.local/' + filename
  )
  try {
    creds = JSON.parse(readFileSync(credPath, 'utf-8'))
  } catch (err) {
    throw new Error(
      `[seed] No se pudo leer /scripts/.local/${filename}.\n` +
      `Error original: ${err.message}`
    )
  }

  for (const [, val] of Object.entries(creds)) {
    if (typeof val === 'string' && val === '<COMPLETAR_AQUI>') {
      console.error(
        `[seed] Credenciales sin completar en seed-credentials.${env}.json. Completar antes de continuar.`
      )
      process.exit(1)
    }
  }

  const serviceRoleKey = creds.service_role_key ?? creds.supabase_service_role_key
  supabase = createClient(creds.supabase_url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  DOMAIN = creds.domain
  DEFAULT_PASSWORD = creds.default_password
  STAFF_FROM_JSON = creds.staff
  PATIENTS_WITH_AUTH = creds.patients_with_auth
  SUPERADMIN_FROM_JSON = creds.superadmin ?? null
}

export function assertCreds() {
  const missing = []
  const serviceRoleKey = creds.service_role_key ?? creds.supabase_service_role_key
  if (!creds.supabase_url) missing.push('supabase_url')
  if (!serviceRoleKey) missing.push('service_role_key')
  if (!creds.domain) missing.push('domain')
  if (!creds.default_password) missing.push('default_password')
  if (!Array.isArray(creds.staff) || creds.staff.length !== 17)
    missing.push('staff (array de 17)')
  if (!Array.isArray(creds.patients_with_auth) || creds.patients_with_auth.length !== 4)
    missing.push('patients_with_auth (array de 4)')
  if (missing.length > 0) {
    throw new Error(`[seed] seed-credentials.json incompleto. Faltan: ${missing.join(', ')}`)
  }
}

// getDbConnectionString — paso psql del toggle de trg_appointment_date_not_past
// (T-STAGING-ENV.1). Solo se llama para env !== 'local' (local usa su connection
// string hardcodeada de siempre). Mismo patrón que scripts/backup-remote.mjs:
// fail-fast si falta la key, ANTES de que el caller mute nada.
export function getDbConnectionString(env) {
  const connStr = creds.db_connection_string
  if (!connStr) {
    throw new Error(
      `[seed] db_connection_string ausente en seed-credentials.${env}.json. ` +
      `Agregar esa key antes de continuar (paso psql del toggle de trigger).`
    )
  }
  return connStr
}

export const TODAY_AR = new Date().toLocaleDateString('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
})

export function daysFromToday(n) {
  const [y, m, d] = TODAY_AR.split('-').map(Number)
  const result = new Date(Date.UTC(y, m - 1, d + n))
  return result.toISOString().slice(0, 10)
}

export function log(msg, ...args) {
  console.log(`[seed] ${msg}`, ...args)
}

export const CLINIC_NAME_TO_UUID = {
  'Clínica Rosario Centro':    'aaaaaaaa-aaaa-aaaa-aaaa-000000000001',
  'Centro Médico Pellegrini':  'aaaaaaaa-aaaa-aaaa-aaaa-000000000002',
  'Consultorio Unipersonal 1': 'aaaaaaaa-aaaa-aaaa-aaaa-000000000003',
  'Consultorio Unipersonal 2': 'aaaaaaaa-aaaa-aaaa-aaaa-000000000004',
}

export const STAFF_EXTRA_DATA = {
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000001': { dni: '28456789', phone: '11 4567 8001' },
  // F-AGENDA-CONTROL.2 (D1): reservation_max_days de prueba en 2 médicos de
  // clínicas distintas, para poder ejercitar el smoke de ventana con y sin
  // feriado superpuesto (FAC.7). El resto de los médicos queda NULL (sin
  // límite, comportamiento actual) — cobertura del caso "médico sin límite".
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000002': { dni: '25123456', phone: '11 4567 8002', matricula: 'MN-12345', reservation_max_days: 30 },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000003': { dni: '26789012', phone: '11 4567 8003', matricula: 'MN-23456' },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000004': { dni: '30123456', phone: '11 4567 8004' },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000005': { dni: '29456789', phone: '11 4567 8005' },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000006': { dni: '27123456', phone: '11 4567 8006', matricula: 'MN-34567' },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000007': { dni: '31789012', phone: '11 4567 8007', matricula: 'MN-45678' },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000008': { dni: '32123456', phone: '11 4567 8008' },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000009': { dni: '24567890', phone: '11 4567 8009', matricula: 'MN-56789', reservation_max_days: 7 },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000010': { dni: '23456789', phone: '11 4567 8010', matricula: 'MN-67890' },
  // --- Relleno smoke F05.2 (paginación Panel SA): 6 ADMIN extra en una clínica.
  //     Prefijo 'cccc' los distingue del staff representativo ('bbbb'). ---
  'cccccccc-cccc-cccc-cccc-000000000001': { dni: '40000001', phone: '11 4000 0001' },
  'cccccccc-cccc-cccc-cccc-000000000002': { dni: '40000002', phone: '11 4000 0002' },
  'cccccccc-cccc-cccc-cccc-000000000003': { dni: '40000003', phone: '11 4000 0003' },
  'cccccccc-cccc-cccc-cccc-000000000004': { dni: '40000004', phone: '11 4000 0004' },
  'cccccccc-cccc-cccc-cccc-000000000005': { dni: '40000005', phone: '11 4000 0005' },
  'cccccccc-cccc-cccc-cccc-000000000006': { dni: '40000006', phone: '11 4000 0006' },
  // --- F-HCD-VERT.2a: doctor Nutrición (no existía ninguno, AS-IS §(d)) ---
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000015': { dni: '33456789', phone: '11 4567 8015', matricula: 'MN-78901' },
}

export const CLINICS = [
  // --- F-LOCATIONS (D11): 2 clínicas con `address` para poder ejercitar el
  //     smoke de "dirección propagada" (lugar default -> email/portal) fuera
  //     de PROD. El resto queda sin address, igual que hoy. ---
  { id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000001', name: 'Clínica Rosario Centro', max_receptionistas: 2, address: 'Córdoba 1234, Rosario, Santa Fe' },
  { id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000002', name: 'Centro Médico Pellegrini', max_receptionistas: 2, address: 'Av. Pellegrini 3456, Rosario, Santa Fe' },
  { id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000003', name: 'Consultorio Dr. Fernández', max_receptionistas: 1 },
  { id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000004', name: 'Consultorio Dra. Romero', max_receptionistas: 1 },
  // --- Relleno smoke F05.2 (paginación Panel SA): con 7 clínicas + PAGE_SIZE=5
  //     el listado de instituciones tiene 2 páginas. Nombres "Seed" para no
  //     confundir con datos representativos. 01-clinics.mjs upserta este array. ---
  { id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000005', name: 'Clínica Seed 05', max_receptionistas: 2 },
  { id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000006', name: 'Clínica Seed 06', max_receptionistas: 2 },
  { id: 'aaaaaaaa-aaaa-aaaa-aaaa-000000000007', name: 'Clínica Seed 07', max_receptionistas: 2 },
]
