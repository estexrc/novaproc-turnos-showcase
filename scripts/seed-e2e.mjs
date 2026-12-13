#!/usr/bin/env node
// ============================================================================
// Seed E2E dedicado — F-SIGNUP-LIFECYCLE / SL.7 fase 2 (Opción B)
// ----------------------------------------------------------------------------
// Siembra en Supabase LOCAL los fixtures mínimos para dejar verde el "Group A"
// de la suite E2E (tests/auth.setup.js, tests/login.spec.js, tests/clinical-flow.spec.js):
//   - 1 clínica E2E activa
//   - Admin A (auth.setup.js, hardcode): admin@example.com / (TEST_ADMIN_PASSWORD)
//   - Admin B (helpers/auth.js): admin-test@novaproc.com / TEST_ADMIN_PASSWORD
//   - Paciente "Probando Ramirez" (DNI 45667789, pre-cargado, user_id NULL)
//
// Reutiliza scripts/seed/_shared.mjs para el cliente service-role.
// IDEMPOTENTE: chequea-antes-de-crear; correrlo dos veces no duplica ni rompe.
// GUARD DURO: aborta sin escribir nada si la URL resuelta no es local.
//
// Uso (stack local levantado):
//   node scripts/seed-e2e.mjs      (alias npm: npm run seed:e2e)
// ============================================================================
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { loadCreds, supabase } from './seed/_shared.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

// TEST_ADMIN_PASSWORD vive en .env.test (no se transcribe acá).
dotenv.config({ path: resolve(__dirname, '../.env.test') })

const CLINIC_ID = 'e2e00000-0000-0000-0000-000000000001'
const PATIENT_ID = 'e2e00000-0000-0000-0000-0000000000a1'
const PRECARGADO_ID = 'e2e00000-0000-0000-0000-0000000000a2'

const log = (msg, ...args) => console.log(`[seed-e2e] ${msg}`, ...args)

// Lee la URL del MISMO archivo que usará _shared para env=local, así el guard
// valida exactamente el target contra el que se va a escribir.
function resolveLocalUrl() {
  const credPath = resolve(__dirname, '.local/seed-credentials.json')
  const creds = JSON.parse(readFileSync(credPath, 'utf-8'))
  return creds.supabase_url
}

async function findUserByEmail(email) {
  const target = email.toLowerCase()
  const perPage = 1000
  let page = 1
  for (;;) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage })
    if (error) throw error
    const found = data.users.find((u) => u.email?.toLowerCase() === target)
    if (found) return found
    if (data.users.length < perPage) return null
    page++
  }
}

async function ensureClinic() {
  const { error } = await supabase
    .from('clinics')
    .upsert({ id: CLINIC_ID, name: 'Clínica E2E', active: true }, { onConflict: 'id' })
  if (error) throw error
  log(`clínica E2E asegurada: ${CLINIC_ID}`)
}

async function ensureAdmin({ email, password, fullName }) {
  let user = await findUserByEmail(email)
  if (user) {
    // Reusar: garantizar password exacto + email confirmado (idempotente).
    const { error } = await supabase.auth.admin.updateUserById(user.id, {
      password,
      email_confirm: true,
    })
    if (error) throw error
    log(`admin reusado: ${email} (${user.id})`)
  } else {
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { role: 'ADMIN', full_name: fullName },
    })
    if (error) throw error
    user = data.user
    log(`admin creado: ${email} (${user.id})`)
  }

  // profile.id = profile.user_id (patrón staff/con-auth). El trigger handle_new_user
  // pudo crear ya la fila; este upsert completa role/clinic_id/accepted_terms.
  const { error: pErr } = await supabase.from('profiles').upsert(
    {
      id: user.id,
      user_id: user.id,
      full_name: fullName,
      role: 'ADMIN',
      email,
      clinic_id: CLINIC_ID,
      accepted_terms: true,
    },
    { onConflict: 'id' }
  )
  if (pErr) throw pErr
  return user.id
}

// Paciente pre-cargado huérfano (user_id NULL). Idempotente por ID FIJO: el upsert
// resetea user_id=null en cada corrida (re-arma el caso "match", que es de un solo
// uso: el alta vincula el precargado y deja de ser huérfano). Targetear por id —y no
// por DNI— lo hace inmune a fichas duplicadas que el alta de un paso pueda crear.
async function ensurePrecargado({ id, fullName, dni, birthDate, nhc, email }) {
  const { data: before, error: selErr } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', id)
    .maybeSingle()
  if (selErr) throw selErr

  const { error: pErr } = await supabase.from('profiles').upsert(
    {
      id,
      user_id: null, // pre-cargado huérfano (caso "match" del alta)
      full_name: fullName,
      dni,
      birth_date: birthDate,
      role: 'PACIENTE',
      email,
      clinic_id: CLINIC_ID,
      accepted_terms: false,
    },
    { onConflict: 'id' }
  )
  if (pErr) throw pErr

  const { error: ptErr } = await supabase.from('patients').upsert(
    { id, nhc, clinic_id: CLINIC_ID },
    { onConflict: 'id' }
  )
  if (ptErr) throw ptErr

  log(`paciente ${before ? 'reseteado' : 'creado'}: ${fullName} (${id})`)
}

// Lógica de sembrado reutilizable: la usa el CLI (`npm run seed:e2e`) y el
// globalSetup de Playwright. Lanza en caso de guard fallido para que el caller
// (suite E2E o CLI) aborte de forma clara, sin escribir nada.
export async function seedE2E() {
  // ── GUARD DURO: solo local, antes de cualquier escritura ──────────────────
  const url = resolveLocalUrl()
  if (!/(^https?:\/\/)?(127\.0\.0\.1|localhost)(:|\/|$)/.test(url)) {
    throw new Error(
      `[seed-e2e] ABORT: la URL resuelta NO es local (${url}). No se escribió nada.`
    )
  }
  if (!process.env.TEST_ADMIN_PASSWORD) {
    throw new Error(
      '[seed-e2e] ABORT: falta TEST_ADMIN_PASSWORD en .env.test. No se escribió nada.'
    )
  }

  loadCreds('local')
  log(`target local OK: ${url}`)

  await ensureClinic()
  await ensureAdmin({
    email: 'admin@example.com',
    password: process.env.TEST_ADMIN_PASSWORD,
    fullName: 'Admin Setup E2E',
  })
  await ensureAdmin({
    email: 'admin-test@novaproc.com',
    password: process.env.TEST_ADMIN_PASSWORD,
    fullName: 'Admin Helper E2E',
  })
  // Paciente del test clinical-flow (búsqueda por DNI desde el admin).
  await ensurePrecargado({
    id: PATIENT_ID,
    fullName: 'Probando Ramirez',
    dni: '45667789',
    birthDate: '1990-01-01',
    nhc: 'PR-45667789',
    email: 'probando.ramirez@e2e.local',
  })
  // Paciente pre-cargado para el caso MATCH del alta de un paso (signup-lifecycle).
  await ensurePrecargado({
    id: PRECARGADO_ID,
    fullName: 'Precargado E2E',
    dni: '30111222',
    birthDate: '1990-01-01',
    nhc: 'PE-30111222',
    email: 'precargado.e2e@e2e.local',
  })

  log('✅ Seed E2E completado')
}

// Auto-ejecución SOLO si se corre directo (CLI: `node scripts/seed-e2e.mjs`).
// Importado (globalSetup) no dispara nada: el caller llama seedE2E() y maneja el error.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  seedE2E().catch((err) => {
    console.error('[seed-e2e] FAILED:', err)
    process.exit(1)
  })
}
