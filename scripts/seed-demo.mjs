#!/usr/bin/env node
// T-SEED-DEMO — datos de demostración para una clínica YA EXISTENTE en staging
// (Danila Nutrición). NO crea la clínica, NO crea staff nuevo, NO toca ningún
// módulo de scripts/seed/ (ver PROHIBIDO de la tarjeta) — reimplementa el
// patrón de escritura directa por service_role que ya usan 03-patients.mjs /
// 04-schedules.mjs, adaptado a un clinic_id externo (ningún módulo de
// scripts/seed/ acepta uno: todos hardcodean su propio universo de 4 clínicas).
//
// Uso:
//   node scripts/seed-demo.mjs --env staging --clinic-id 7c2e3016-57f9-4b30-81c6-4f187518b24b
//
// Reusa de scripts/seed/_shared.mjs SOLO lo genuinamente genérico y sin estado
// acoplado a la clínica (daysFromToday/log). Las credenciales se leen acá de
// forma independiente porque el guardrail de project-ref (B2) necesita el
// supabase_url crudo, que _shared.mjs no expone (solo el client ya construido).

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { daysFromToday, log } from './seed/_shared.mjs'

const REQUIRED_ENV = 'staging'
const REQUIRED_PROJECT_REF = 'TU_PROJECT_REF_STG'
const REQUIRED_CLINIC_NAME = 'Danila Nutrición'
const NUTRITION_SPECIALTY = 'Nutrición' // A2: string exacto de src/components/hcd/verticals/registry.js
const DEMO_EMAIL_DOMAIN = 'demo.novaproc.com' // constante propia — este script NO comparte dominio con seed.mjs

function fail(msg) {
  console.error(`[seed-demo] ABORT: ${msg}`)
  process.exit(1)
}

// ─────────────────────────────────────────────────────────────────────────
// CLI + credenciales + guardrails (B1/B2)
// ─────────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]
    if (tok === '--env') args.env = argv[++i]
    else if (tok.startsWith('--env=')) args.env = tok.slice('--env='.length)
    else if (tok === '--clinic-id') args.clinicId = argv[++i]
    else if (tok.startsWith('--clinic-id=')) args.clinicId = tok.slice('--clinic-id='.length)
  }
  return args
}

function loadStagingCreds() {
  const credPath = resolve(dirname(fileURLToPath(import.meta.url)), '.local', 'seed-credentials.staging.json')
  let raw
  try {
    raw = readFileSync(credPath, 'utf-8')
  } catch (err) {
    fail(`no se pudo leer scripts/.local/seed-credentials.staging.json: ${err.message}`)
  }
  const creds = JSON.parse(raw)
  const serviceRoleKey = creds.service_role_key ?? creds.supabase_service_role_key
  if (!creds.supabase_url) fail('seed-credentials.staging.json: falta supabase_url')
  if (!serviceRoleKey) fail('seed-credentials.staging.json: falta service_role_key/supabase_service_role_key')
  if (!creds.db_connection_string) fail('seed-credentials.staging.json: falta db_connection_string')
  if (!creds.default_password) fail('seed-credentials.staging.json: falta default_password')
  // Nunca loguear ninguno de estos valores (PROHIBIDO).
  return {
    supabaseUrl: creds.supabase_url,
    serviceRoleKey,
    dbConnectionString: creds.db_connection_string,
    defaultPassword: creds.default_password,
  }
}

function extractProjectRef(supabaseUrl) {
  const match = /^https:\/\/([a-z0-9-]+)\.supabase\.co/i.exec(supabaseUrl ?? '')
  return match ? match[1] : null
}

// Duplicado deliberado de scripts/seed.mjs (helper local, no exportado, no
// modificable per PROHIBIDO). Envuelve trg_appointment_date_not_past (F-BUG7)
// alrededor del insert de turnos pasados — sin esto, el trigger BEFORE
// INSERT rechaza appointment_date < hoy(AR).
function psql(sql, connectionString) {
  try {
    execSync(`psql "${connectionString}" -c "${sql.replace(/"/g, '\\"')}"`, { stdio: 'pipe' })
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString().trim() : ''
    throw new Error(`[psql] falló (SQL: ${sql}, exit ${err.status}): ${stderr}`)
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Helpers puros
// ─────────────────────────────────────────────────────────────────────────

function initials(fullName) {
  return fullName.split(/\s+/).map((w) => w[0]?.toUpperCase() ?? '').join('')
}

function slugifyLocalPart(fullName) {
  return fullName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z\s]/g, '')
    .trim()
    .split(/\s+/)
    .join('.')
}

function assignEmails(patients) {
  const seen = new Map()
  return patients.map((p) => {
    const base = slugifyLocalPart(p.fullName)
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    const localPart = n === 1 ? base : `${base}${n}`
    return { ...p, email: `${localPart}@${DEMO_EMAIL_DOMAIN}` }
  })
}

function isWeekdayOffset(offsetDays) {
  const [y, m, d] = daysFromToday(offsetDays).split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return dow >= 1 && dow <= 5
}

function pastWeekdayOffsets(count, maxLookback) {
  const offsets = []
  for (let n = 1; n <= maxLookback && offsets.length < count; n++) {
    if (isWeekdayOffset(-n)) offsets.push(-n)
  }
  return offsets
}

async function findExistingId(supabase, table, filters) {
  let query = supabase.from(table).select('id')
  for (const [column, value] of Object.entries(filters)) {
    query = query.eq(column, value)
  }
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

async function loadHealthInsuranceMap(supabase) {
  // Duplicado de la función local (no exportada) de scripts/seed/03-patients.mjs.
  const { data, error } = await supabase.from('health_insurances').select('id, name')
  if (error) throw error
  return new Map(data.map((hi) => [hi.name, hi.id]))
}

// ─────────────────────────────────────────────────────────────────────────
// B5 — datos de los 18 pacientes
// ─────────────────────────────────────────────────────────────────────────

const PATIENTS_BASE = [
  { fullName: 'Laura Giménez', dni: '33456789', birthDate: '1988-04-12', sex: 'Femenino', phone: '341 555 6001', address: 'San Martín 1450, Rosario, Santa Fe' },
  { fullName: 'Martín Ibarra', dni: '30123456', birthDate: '1982-11-03', sex: 'Masculino', phone: '341 555 6002', address: 'Córdoba 2210, Rosario, Santa Fe' },
  { fullName: 'Sofía Acosta', dni: '38234567', birthDate: '1995-02-27', sex: 'Femenino', phone: '341 555 6003', address: 'Pellegrini 1890, Rosario, Santa Fe' },
  { fullName: 'Nicolás Ferreyra', dni: '27345678', birthDate: '1979-07-19', sex: 'Masculino', phone: '341 555 6004', address: 'Urquiza 745, Rosario, Santa Fe' },
  { fullName: 'Valentina Suárez', dni: '41456789', birthDate: '1999-09-05', sex: 'Femenino', phone: '341 555 6005', address: 'Mitre 1120, Rosario, Santa Fe' },
  { fullName: 'Bruno Cáceres', dni: '25567890', birthDate: '1974-01-30', sex: 'Masculino', phone: '341 555 6006', address: 'Moreno 980, Rosario, Santa Fe' },
  { fullName: 'Camila Domínguez', dni: '36678901', birthDate: '1991-06-14', sex: 'Femenino', phone: '341 555 6007', address: 'Balcarce 1560, Rosario, Santa Fe' },
  { fullName: 'Agustín Paredes', dni: '29789012', birthDate: '1985-12-22', sex: 'Masculino', phone: '341 555 6008', address: 'San Lorenzo 2330, Rosario, Santa Fe' },
  { fullName: 'Micaela Benítez', dni: '40890123', birthDate: '1997-03-08', sex: 'Femenino', phone: '341 555 6009', address: 'Entre Ríos 675, Rosario, Santa Fe' },
  { fullName: 'Franco Roldán', dni: '23901234', birthDate: '1968-10-17', sex: 'Masculino', phone: '341 555 6010', address: 'Rioja 1340, Rosario, Santa Fe' },
  { fullName: 'Julieta Aguirre', dni: '34012345', birthDate: '1989-05-25', sex: 'Femenino', phone: '341 555 6011', address: 'Sarmiento 2005, Rosario, Santa Fe' },
  { fullName: 'Tomás Villalba', dni: '26123456', birthDate: '1976-08-09', sex: 'Masculino', phone: '341 555 6012', address: 'Catamarca 890, Rosario, Santa Fe' },
  { fullName: 'Rocío Medina', dni: '39234567', birthDate: '1993-12-01', sex: 'Femenino', phone: '341 555 6013', address: 'Alvear 1670, Rosario, Santa Fe' },
  { fullName: 'Ezequiel Sosa', dni: '31345678', birthDate: '1983-04-16', sex: 'Masculino', phone: '341 555 6014', address: 'Tucumán 1230, Rosario, Santa Fe' },
  { fullName: 'Antonella Ríos', dni: '24456789', birthDate: '1971-02-28', sex: 'Femenino', phone: '341 555 6015', address: 'Paraguay 540, Rosario, Santa Fe' },
  { fullName: 'Matías Correa', dni: '37567890', birthDate: '1992-09-11', sex: 'Masculino', phone: '341 555 6016', address: 'Junín 1780, Rosario, Santa Fe' },
  { fullName: 'Carolina Núñez', dni: '28678901', birthDate: '1981-07-04', sex: 'Femenino', phone: '341 555 6017', address: 'Salta 990, Rosario, Santa Fe' },
  { fullName: 'Joaquín Bazán', dni: '32789012', birthDate: '1986-11-20', sex: 'Masculino', phone: '341 555 6018', address: 'Corrientes 2140, Rosario, Santa Fe' },
]

const PORTAL_PATIENT_INDEXES = [0, 1] // Laura Giménez, Martín Ibarra — cuentas de portal para la demo (B5)
const INSURERS = ['OSDE', 'Swiss Medical', 'IAPOS', 'PAMI', 'Galeno'] // catálogo real, ver TSEEDOS1
const INSURER_CODE = { OSDE: 'OSDE', 'Swiss Medical': 'SM', IAPOS: 'IAPOS', PAMI: 'PAMI', Galeno: 'GAL' }

// 4 pacientes con antecedentes + medicación activa (B7). Índices sobre PATIENTS.
const BACKGROUND_PROFILES = [
  { patientIndex: 0, personal_illnesses: 'Sobrepeso grado I. Sin comorbilidades cardiovasculares.', allergies: 'Ninguna conocida', chronic_meds: 'Levotiroxina 50mcg/día', family_history: 'Madre con diabetes tipo 2', habits_smoking: 'No fumadora', habits_alcohol: 'Consumo social ocasional', habits_physical: 'Sedentaria, inicia plan de caminatas', habits_diet: 'Alta en hidratos de carbono refinados, en proceso de ajuste', medication: { drug_name: 'Levotiroxina', dose: '50mcg', frequency: '1 vez al día en ayunas', instructions: 'Oral' } },
  { patientIndex: 3, personal_illnesses: 'Dislipemia mixta diagnosticada en 2023.', allergies: 'Ninguna conocida', chronic_meds: 'Atorvastatina 20mg/día', family_history: 'Padre con infarto a los 58 años', habits_smoking: 'Exfumador (abandonó 2019)', habits_alcohol: 'Consumo moderado', habits_physical: 'Fútbol recreativo los fines de semana', habits_diet: 'Rica en grasas saturadas, indicado ajuste', medication: { drug_name: 'Atorvastatina', dose: '20mg', frequency: '1 vez al día por la noche', instructions: 'Oral' } },
  { patientIndex: 6, personal_illnesses: 'SOP (Síndrome de Ovario Poliquístico) diagnosticado en 2021.', allergies: 'Penicilina (rash cutáneo)', chronic_meds: 'Metformina 850mg/día', family_history: 'Hermana con SOP', habits_smoking: 'No fumadora', habits_alcohol: 'No consume', habits_physical: 'Yoga 2 veces por semana', habits_diet: 'Baja en índice glucémico, buena adherencia', medication: { drug_name: 'Metformina', dose: '850mg', frequency: '1 vez al día con la cena', instructions: 'Oral' } },
  { patientIndex: 9, personal_illnesses: 'HTA controlada con medicación.', allergies: 'Ninguna conocida', chronic_meds: 'Losartán 50mg/día', family_history: 'Padre con HTA', habits_smoking: 'No fumador', habits_alcohol: 'Consumo ocasional', habits_physical: 'Caminatas 3 veces por semana', habits_diet: 'Dieta hiposódica en curso', medication: { drug_name: 'Losartán', dose: '50mg', frequency: '1 vez al día', instructions: 'Oral' } },
]

// 5 pacientes con curva de Nutrición (B8): 4 mediciones c/u, ~3 semanas de separación,
// tendencia de peso descendente. NUTRITION_OFFSETS común a los 5 (gaps parejos de 21 días).
const NUTRITION_OFFSETS = [-70, -49, -28, -7]
const NUTRITION_PROFILES = [
  { patientIndex: 0, tallaCm: 165, weights: [78.5, 76.8, 75.0, 73.2] },
  { patientIndex: 2, tallaCm: 160, weights: [82.0, 80.1, 78.5, 76.9] },
  { patientIndex: 5, tallaCm: 178, weights: [95.0, 92.7, 90.8, 88.5] },
  { patientIndex: 8, tallaCm: 158, weights: [70.0, 68.6, 67.3, 65.9] },
  { patientIndex: 11, tallaCm: 182, weights: [98.0, 95.5, 93.1, 90.8] },
]

const CONSULT_POOL = [
  { height: '165', weight: '78', bp: '118/76', hr: '72', reason: 'Primera consulta nutricional', evo: 'Se indica plan alimentario hipocalórico. Control en 3 semanas.' },
  { height: '178', weight: '92', bp: '128/82', hr: '76', reason: 'Control de seguimiento nutricional', evo: 'Buena adherencia al plan. Se ajustan macronutrientes.' },
  { height: '160', weight: '70', bp: '110/70', hr: '68', reason: 'Evaluación antropométrica de control', evo: 'Descenso de peso sostenido. Se mantiene plan actual.' },
  { height: '182', weight: '95', bp: '130/85', hr: '78', reason: 'Consulta por dislipemia y sobrepeso', evo: 'Se refuerza pauta de actividad física. Laboratorio de control solicitado.' },
  { height: '158', weight: '65', bp: '112/72', hr: '70', reason: 'Control mensual', evo: 'Circunferencia de cintura en descenso. Buena tolerancia al plan.' },
  { height: '172', weight: '80', bp: '120/78', hr: '74', reason: 'Consulta de seguimiento', evo: 'Se incorporan pautas de actividad física progresiva.' },
  { height: '168', weight: '74', bp: '116/74', hr: '71', reason: 'Control nutricional de rutina', evo: 'Evolución favorable. Continúa plan indicado.' },
]

// ─────────────────────────────────────────────────────────────────────────
// B6 — construcción de turnos (pasados + futuros), sin violar
// appointments_no_overlap / unique_appointment_slot
// ─────────────────────────────────────────────────────────────────────────

const PAST_STATUS_PATTERN = ['ATENDIDO', 'ATENDIDO', 'ATENDIDO', 'CANCELADO', 'ATENDIDO', 'ATENDIDO', 'ATENDIDO', 'CANCELADO', 'ATENDIDO', 'ATENDIDO', 'ATENDIDO', 'CANCELADO', 'ATENDIDO', 'ATENDIDO']
const PAST_TIME_POOL = ['09:00', '10:00', '11:00', '12:00', '16:00', '17:00', '18:00']
const DURATION_POOL = [30, 60]

function buildPastAppointments(patients) {
  // Cada turno pasado cae en un día hábil DISTINTO (contención garantizada:
  // el EXCLUDE de solapamiento es por rango de tiempo, y días distintos nunca
  // se intersecan) — evita tener que razonar sobre solapamientos intra-día.
  const offsets = pastWeekdayOffsets(PAST_STATUS_PATTERN.length, 25)
  if (offsets.length < PAST_STATUS_PATTERN.length) {
    throw new Error(`No se encontraron suficientes días hábiles pasados (necesarios ${PAST_STATUS_PATTERN.length}, hallados ${offsets.length}).`)
  }
  return offsets.map((offsetDays, i) => ({
    offsetDays,
    startTime: PAST_TIME_POOL[i % PAST_TIME_POOL.length],
    durationMinutes: DURATION_POOL[i % DURATION_POOL.length],
    status: PAST_STATUS_PATTERN[i],
    patient: patients[i % patients.length],
  }))
}

function buildFutureAppointments(patients) {
  // offset 0 (hoy) y 1 (mañana) van SIEMPRE, con 2 turnos cada uno (mañana +
  // tarde, sin solape) — requisito explícito de B6. El resto llena días 2..9
  // (10 días corridos en total desde hoy) con 1 turno cada uno: 2+2+8 = 12.
  const templates = [
    { offsetDays: 0, startTime: '09:00', durationMinutes: 30 },
    { offsetDays: 0, startTime: '16:00', durationMinutes: 60 },
    { offsetDays: 1, startTime: '10:00', durationMinutes: 30 },
    { offsetDays: 1, startTime: '17:00', durationMinutes: 30 },
  ]
  const extraTimes = ['09:30', '11:00', '16:00', '17:30', '10:30', '12:00', '15:30', '18:00']
  for (let day = 2, i = 0; day <= 9; day++, i++) {
    templates.push({
      offsetDays: day,
      startTime: extraTimes[i % extraTimes.length],
      durationMinutes: DURATION_POOL[i % DURATION_POOL.length],
    })
  }
  return templates.map((t, i) => ({
    ...t,
    status: 'CONFIRMADO',
    patient: patients[(i + PAST_STATUS_PATTERN.length) % patients.length],
  }))
}

// ─────────────────────────────────────────────────────────────────────────
// main
// ─────────────────────────────────────────────────────────────────────────

async function main() {
  const { env, clinicId } = parseArgs(process.argv.slice(2))
  if (!clinicId) fail('--clinic-id es obligatorio (uuid de la clínica destino).')
  if (env !== REQUIRED_ENV) fail(`--env debe ser "${REQUIRED_ENV}" (recibido: ${env ?? '(ausente)'}).`)

  const creds = loadStagingCreds()

  // GUARDRAIL DURO 1/2 (B2): project ref, ANTES de crear ningún client.
  const projectRef = extractProjectRef(creds.supabaseUrl)
  if (projectRef !== REQUIRED_PROJECT_REF) {
    fail(`el project ref resuelto de supabase_url ("${projectRef ?? 'no reconocido'}") no coincide con el esperado ("${REQUIRED_PROJECT_REF}"). Este script solo corre contra ese proyecto de staging.`)
  }

  const supabase = createClient(creds.supabaseUrl, creds.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  // GUARDRAIL DURO 2/2 (B2): la clínica destino debe existir y llamarse EXACTO
  // 'Danila Nutrición'. .maybeSingle() porque 0 filas es un resultado válido
  // a distinguir de "existe pero con otro nombre" (Regla #7 del proyecto).
  const { data: clinic, error: clinicError } = await supabase
    .from('clinics')
    .select('id, name')
    .eq('id', clinicId)
    .maybeSingle()
  if (clinicError) throw clinicError
  if (!clinic) fail(`no existe una clínica con id ${clinicId} en este proyecto.`)
  if (clinic.name !== REQUIRED_CLINIC_NAME) {
    fail(`la clínica ${clinicId} existe pero su nombre es "${clinic.name}" — se esperaba "${REQUIRED_CLINIC_NAME}".`)
  }
  log(`Guardrails OK — project_ref=${projectRef}, clínica="${clinic.name}"`)

  // ── B3: OWNER existente + upsert de su fila doctors ──────────────────────
  const { data: owner, error: ownerError } = await supabase
    .from('profiles')
    .select('id')
    .eq('clinic_id', clinicId)
    .eq('role', 'OWNER')
    .maybeSingle()
  if (ownerError) throw ownerError
  if (!owner) fail(`no se encontró un profile con role=OWNER para la clínica ${clinicId}.`)

  const { error: doctorError } = await supabase
    .from('doctors')
    .upsert(
      {
        id: owner.id,
        specialty: NUTRITION_SPECIALTY,
        license_number: 'MN-DN-58214', // distintiva a propósito — no puedo verificar unicidad contra staging desde acá (ver reporte)
        shift_duration: 30,
        hourly_rate: 15000,
        clinic_id: clinicId,
      },
      { onConflict: 'id' }
    )
  if (doctorError) throw doctorError
  log('Doctora (OWNER → doctors): upsert OK')

  // ── B4: agenda lunes-viernes 09-13 / 15-19, slot 30' ─────────────────────
  // Full-replace manual (delete + insert): schedules no tiene UNIQUE (mismo
  // motivo por el que guardar_agenda_medico hace DELETE+INSERT), y esa RPC no
  // es invocable acá (SECURITY INVOKER, requiere sesión de usuario — ver A4).
  const { error: delSchedError } = await supabase.from('schedules').delete().eq('doctor_id', owner.id).eq('clinic_id', clinicId)
  if (delSchedError) throw delSchedError

  const scheduleRows = []
  for (let day = 1; day <= 5; day++) {
    scheduleRows.push(
      { doctor_id: owner.id, clinic_id: clinicId, day_of_week: day, start_time: '09:00', end_time: '13:00', slot_duration: 30, is_active: true },
      { doctor_id: owner.id, clinic_id: clinicId, day_of_week: day, start_time: '15:00', end_time: '19:00', slot_duration: 30, is_active: true }
    )
  }
  const { error: schedError } = await supabase.from('schedules').insert(scheduleRows)
  if (schedError) throw schedError
  log(`Schedules: ${scheduleRows.length} insertados`)

  // ── B5: 18 pacientes ──────────────────────────────────────────────────────
  const patientsRaw = PATIENTS_BASE.map((p, i) => ({
    ...p,
    obraSocial: INSURERS[i % INSURERS.length],
    portal: PORTAL_PATIENT_INDEXES.includes(i),
  }))
  const patientsWithEmail = assignEmails(patientsRaw)

  const hiByName = await loadHealthInsuranceMap(supabase)
  const sinMatch = [...new Set(patientsWithEmail.map((p) => p.obraSocial))].filter((name) => !hiByName.has(name))
  if (sinMatch.length > 0) {
    throw new Error(`obra_social sin match exacto en catálogo health_insurances: ${sinMatch.join(', ')}`)
  }

  let patientsCreated = 0
  let patientsExisting = 0
  const patients = []
  for (const p of patientsWithEmail) {
    // Bug #5 (regla del proyecto): dedupe SIEMPRE con .eq('role','PACIENTE') —
    // sin eso un admin con el mismo DNI rompería la búsqueda.
    const { data: existing, error: findError } = await supabase
      .from('profiles')
      .select('id')
      .eq('dni', p.dni)
      .eq('role', 'PACIENTE')
      .eq('clinic_id', clinicId)
      .maybeSingle()
    if (findError) throw findError

    const id = existing?.id ?? randomUUID()
    const healthInsuranceId = hiByName.get(p.obraSocial)

    if (p.portal) {
      const { error: authError } = await supabase.auth.admin.createUser({
        id,
        email: p.email,
        password: creds.defaultPassword,
        email_confirm: true,
        user_metadata: { role: 'PACIENTE', full_name: p.fullName },
      })
      if (authError) {
        const msg = authError.message?.toLowerCase() ?? ''
        if (!msg.includes('already') && !msg.includes('registered') && !msg.includes('exists')) throw authError
      }
    }

    const { error: profileError } = await supabase
      .from('profiles')
      .upsert(
        {
          id,
          user_id: p.portal ? id : null,
          full_name: p.fullName,
          role: 'PACIENTE',
          email: p.email,
          dni: p.dni,
          phone: p.phone,
          birth_date: p.birthDate,
          biological_sex: p.sex,
          gender: p.sex,
          address: p.address,
          clinic_id: clinicId,
          accepted_terms: p.portal,
          health_insurance_id: healthInsuranceId,
        },
        { onConflict: 'id' }
      )
    if (profileError) throw profileError

    const insurerCode = INSURER_CODE[p.obraSocial]
    const { error: patientError } = await supabase
      .from('patients')
      .upsert(
        {
          id,
          nhc: `${initials(p.fullName)}-${p.dni}`,
          emergency_contact: `Familiar de ${p.fullName} - 341 555 70${p.dni.slice(-2)}`,
          obra_social: p.obraSocial,
          numero_afiliado: `${insurerCode}-${p.dni}`,
          clinic_id: clinicId,
        },
        { onConflict: 'id' }
      )
    if (patientError) throw patientError

    if (existing) patientsExisting++
    else patientsCreated++
    patients.push({ ...p, id })
  }
  log(`Pacientes: ${patientsCreated} nuevos, ${patientsExisting} ya existían (18 total)`)

  // ── B6: turnos pasados + futuros ─────────────────────────────────────────
  const past = buildPastAppointments(patients)
  const future = buildFutureAppointments(patients)
  const allAppointments = [...past, ...future]

  let apptCreated = 0
  let apptSkipped = 0
  const attended = [] // { appointmentId, patientId }

  log('Deshabilitando trigger de fecha para turnos históricos...')
  psql('ALTER TABLE appointments DISABLE TRIGGER trg_appointment_date_not_past', creds.dbConnectionString)
  try {
    for (const appt of allAppointments) {
      const appointmentDate = daysFromToday(appt.offsetDays)
      const existingId = await findExistingId(supabase, 'appointments', {
        doctor_id: owner.id,
        appointment_date: appointmentDate,
        start_time: appt.startTime,
      })

      let apptId = existingId
      if (existingId) {
        apptSkipped++
      } else {
        apptId = randomUUID()
        const { error } = await supabase.from('appointments').insert({
          id: apptId,
          doctor_id: owner.id,
          patient_id: appt.patient.id,
          clinic_id: clinicId,
          appointment_date: appointmentDate,
          start_time: appt.startTime,
          duration_minutes: appt.durationMinutes,
          status: appt.status,
          price: 15000,
          notes: appt.status === 'ATENDIDO' ? 'Consulta de seguimiento nutricional' : null,
          cancellation_reason: appt.status === 'CANCELADO' ? 'Paciente reprogramó' : null,
        })
        if (error) throw error
        apptCreated++
      }

      if (appt.status === 'ATENDIDO') attended.push({ appointmentId: apptId, patientId: appt.patient.id })
    }
  } finally {
    psql('ALTER TABLE appointments ENABLE TRIGGER trg_appointment_date_not_past', creds.dbConnectionString)
    log('Trigger de fecha re-habilitado.')
  }
  log(`Appointments: ${apptCreated} nuevos, ${apptSkipped} ya existían`)

  // ── B7 (1/2): consulta por cada turno pasado ATENDIDO ────────────────────
  let consultCreated = 0
  let consultSkipped = 0
  for (let i = 0; i < attended.length; i++) {
    const { appointmentId, patientId } = attended[i]
    const existingConsultId = await findExistingId(supabase, 'consultations', { appointment_id: appointmentId })
    if (existingConsultId) {
      consultSkipped++
      continue
    }
    const pool = CONSULT_POOL[i % CONSULT_POOL.length]
    const { error } = await supabase.from('consultations').insert({
      id: randomUUID(),
      appointment_id: appointmentId,
      patient_id: patientId,
      doctor_id: owner.id,
      clinic_id: clinicId,
      height: pool.height,
      weight: pool.weight,
      blood_pressure: pool.bp,
      heart_rate: pool.hr,
      reason_for_visit: pool.reason,
      evolution_notes: pool.evo,
      is_private: false,
    })
    if (error) throw error
    consultCreated++
  }
  log(`Consultations: ${consultCreated} nuevas, ${consultSkipped} ya existían`)

  // ── B7 (2/2): 4 pacientes con antecedentes + medicación activa ───────────
  const backgroundRows = BACKGROUND_PROFILES.map((b) => ({
    patient_id: patients[b.patientIndex].id,
    clinic_id: clinicId,
    personal_illnesses: b.personal_illnesses,
    allergies: b.allergies,
    chronic_meds: b.chronic_meds,
    family_history: b.family_history,
    habits_smoking: b.habits_smoking,
    habits_alcohol: b.habits_alcohol,
    habits_physical: b.habits_physical,
    habits_diet: b.habits_diet,
  }))
  const { error: bgError } = await supabase.from('patient_backgrounds').upsert(backgroundRows, { onConflict: 'patient_id' })
  if (bgError) throw bgError

  let medCreated = 0
  let medSkipped = 0
  for (const b of BACKGROUND_PROFILES) {
    const patientId = patients[b.patientIndex].id
    const existingMedId = await findExistingId(supabase, 'active_medications', {
      patient_id: patientId,
      clinic_id: clinicId,
      drug_name: b.medication.drug_name,
    })
    if (existingMedId) {
      medSkipped++
      continue
    }
    const { error } = await supabase.from('active_medications').insert({
      id: randomUUID(),
      patient_id: patientId,
      clinic_id: clinicId,
      drug_name: b.medication.drug_name,
      dose: b.medication.dose,
      frequency: b.medication.frequency,
      instructions: b.medication.instructions,
      status: 'Activo',
    })
    if (error) throw error
    medCreated++
  }
  log(`Patient backgrounds: ${backgroundRows.length} upserted. Active medications: ${medCreated} nuevas, ${medSkipped} ya existían`)

  // ── B8: curva de Nutrición — 5 pacientes x 4 mediciones ──────────────────
  let nutriCreated = 0
  let nutriSkipped = 0
  for (const np of NUTRITION_PROFILES) {
    const patient = patients[np.patientIndex]
    for (let i = 0; i < NUTRITION_OFFSETS.length; i++) {
      const offsetDays = NUTRITION_OFFSETS[i]
      const createdAt = `${daysFromToday(offsetDays)}T09:00:00-03:00`
      const existingId = await findExistingId(supabase, 'nutrition_measurements', {
        patient_id: patient.id,
        created_at: createdAt,
      })
      if (existingId) {
        nutriSkipped++
        continue
      }
      const pesoKg = np.weights[i]
      const progress = i / (np.weights.length - 1)
      const { error } = await supabase.from('nutrition_measurements').insert({
        id: randomUUID(),
        patient_id: patient.id,
        clinic_id: clinicId,
        doctor_id: owner.id,
        peso_kg: pesoKg,
        talla_cm: np.tallaCm,
        masa_muscular_kg: Math.round(((np.tallaCm / 100) * 19 * (1 + progress * 0.02)) * 10) / 10,
        masa_grasa_kg: Math.round((pesoKg * (0.32 - progress * 0.04)) * 10) / 10,
        grasa_corporal_pct: Math.round((32 - progress * 5) * 10) / 10,
        circ_cintura_cm: Math.round(104 - progress * 10),
        circ_cadera_cm: Math.round(112 - progress * 6),
        circ_brazo_cm: Math.round((33 - progress * 2) * 10) / 10,
        notas:
          i === 0
            ? 'Primera medición antropométrica. Objetivo: descenso de peso gradual.'
            : i === np.weights.length - 1
              ? 'Buena evolución sostenida. Mantener plan actual.'
              : null,
        created_at: createdAt,
      })
      if (error) throw error
      nutriCreated++
    }
  }
  log(`Nutrition measurements: ${nutriCreated} nuevas, ${nutriSkipped} ya existían`)

  // ── B10: resumen final ────────────────────────────────────────────────────
  log('=== Resumen T-SEED-DEMO ===')
  log(`Clínica: ${clinic.name} (${clinicId})`)
  log(`Doctora (OWNER→doctors): 1 upsert`)
  log(`Schedules: ${scheduleRows.length}`)
  log(`Pacientes: ${patientsCreated} nuevos + ${patientsExisting} existentes = 18`)
  log(`Appointments: ${apptCreated} nuevos + ${apptSkipped} existentes = ${allAppointments.length} (${past.length} pasados, ${future.length} futuros)`)
  log(`Consultations: ${consultCreated} nuevas + ${consultSkipped} existentes`)
  log(`Patient backgrounds: ${backgroundRows.length}`)
  log(`Active medications: ${medCreated} nuevas + ${medSkipped} existentes`)
  log(`Nutrition measurements: ${nutriCreated} nuevas + ${nutriSkipped} existentes`)
  log('✅ Seed demo completado')
}

main().catch((err) => {
  console.error('[seed-demo] FAILED:', err)
  process.exit(1)
})
