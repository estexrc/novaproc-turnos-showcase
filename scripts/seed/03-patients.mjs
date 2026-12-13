import { supabase, PATIENTS_WITH_AUTH, CLINIC_NAME_TO_UUID, DOMAIN, log } from './_shared.mjs'

function initials(fullName) {
  return fullName
    .split(/\s+/)
    .map(w => w.replace(/[^A-Za-záéíóúÁÉÍÓÚñÑ]/g, ''))
    .filter(w => w.length > 0)
    .map(w => w[0].toUpperCase())
    .join('')
}

function nameSlug(fullName) {
  return fullName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

// Datos extra para los 4 pacientes con auth (por UUID)
const PATIENTS_AUTH_EXTRA = {
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000011': {
    dni: '40123456', phone: '341 555 1001', birth_date: '1990-05-15',
    biological_sex: 'Masculino', gender: 'Masculino',
    emergency_contact: 'María González - 341 555 9001',
    obra_social: 'OSDE', numero_afiliado: 'OSDE-40123456',
  },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000012': {
    dni: '38234567', phone: '341 555 1002', birth_date: '1985-09-22',
    biological_sex: 'Femenino', gender: 'Femenino',
    emergency_contact: 'Carlos López - 341 555 9002',
    obra_social: 'Swiss Medical', numero_afiliado: 'SM-38234567',
  },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000013': {
    dni: '54345678', phone: '341 555 1003', birth_date: '2014-03-10',
    biological_sex: 'Masculino', gender: 'Masculino',
    emergency_contact: 'Roberto García - 341 555 9003',
    obra_social: 'IAPOS', numero_afiliado: 'IAPOS-54345678',
  },
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000014': {
    dni: '35456789', phone: '341 555 1004', birth_date: '1992-11-28',
    biological_sex: 'Femenino', gender: 'Femenino',
    emergency_contact: 'Ana Torres - 341 555 9004',
    // Sin cobertura a propósito (T-SEED-OBRAS-SOCIALES .2, D6) — paciente con
    // cuenta para el smoke de F-COBERTURAS .4 caso "FK nulo".
    obra_social: null, numero_afiliado: null,
  },
}

const CLINIC_A = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000001'
const CLINIC_B = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000002'
const CLINIC_C = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000003'
const CLINIC_D = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000004'

// 21 pacientes extra sin auth
const EXTRA_PATIENTS = [
  // Clínica A (7 pacientes, cardiología/clínica médica)
  { id: 'cccccccc-cccc-cccc-cccc-000100000002', full_name: 'Martín Rodríguez', dni: '35234567', phone: '341 555 2002', birth_date: '1978-04-12', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_A, obra_social: 'OSDE', numero_afiliado: 'OSDE-35234567', emergency_contact: 'Rosa Rodríguez - 341 555 8002' },
  { id: 'cccccccc-cccc-cccc-cccc-000100000003', full_name: 'Ana García', dni: '28345678', phone: '341 555 2003', birth_date: '1982-09-25', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_A, obra_social: 'Swiss Medical', numero_afiliado: 'SM-28345678', emergency_contact: 'Pedro García - 341 555 8003' },
  { id: 'cccccccc-cccc-cccc-cccc-000100000004', full_name: 'Carlos Fernández', dni: '22456789', phone: '341 555 2004', birth_date: '1965-11-08', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_A, obra_social: 'PAMI', numero_afiliado: 'PAMI-22456789', emergency_contact: 'Lucía Fernández - 341 555 8004' },
  { id: 'cccccccc-cccc-cccc-cccc-000100000005', full_name: 'Laura Pérez', dni: '30567890', phone: '341 555 2005', birth_date: '1994-02-17', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_A, obra_social: 'Galeno', numero_afiliado: 'GAL-30567890', emergency_contact: 'Julio Pérez - 341 555 8005' },
  { id: 'cccccccc-cccc-cccc-cccc-000100000006', full_name: 'Diego López', dni: '33678901', phone: '341 555 2006', birth_date: '1988-07-30', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_A, obra_social: 'OSDE', numero_afiliado: 'OSDE-33678901', emergency_contact: 'Marta López - 341 555 8006' },
  { id: 'cccccccc-cccc-cccc-cccc-000100000007', full_name: 'Natalia Martínez', dni: '27789012', phone: '341 555 2007', birth_date: '1975-12-03', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_A, obra_social: 'IAPOS', numero_afiliado: 'IAPOS-27789012', emergency_contact: 'Pablo Martínez - 341 555 8007' },
  { id: 'cccccccc-cccc-cccc-cccc-000100000008', full_name: 'Pablo González', dni: '36890123', phone: '341 555 2008', birth_date: '1970-06-20', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_A, obra_social: 'Swiss Medical', numero_afiliado: 'SM-36890123', emergency_contact: 'Elena González - 341 555 8008' },

  // Clínica B (7 pacientes, traumatología/dermatología)
  { id: 'cccccccc-cccc-cccc-cccc-000200000002', full_name: 'Roberto Díaz', dni: '34123456', phone: '341 555 3002', birth_date: '1980-03-14', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_B, obra_social: 'OSDE', numero_afiliado: 'OSDE-34123456', emergency_contact: 'Carmen Díaz - 341 555 8102' },
  { id: 'cccccccc-cccc-cccc-cccc-000200000003', full_name: 'Marina Sánchez', dni: '29234567', phone: '341 555 3003', birth_date: '1991-08-06', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_B, obra_social: 'Galeno', numero_afiliado: 'GAL-29234567', emergency_contact: 'Luis Sánchez - 341 555 8103' },
  { id: 'cccccccc-cccc-cccc-cccc-000200000004', full_name: 'Lucas Ruiz', dni: '38345678', phone: '341 555 3004', birth_date: '1996-05-22', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_B, obra_social: 'Swiss Medical', numero_afiliado: 'SM-38345678', emergency_contact: 'Sandra Ruiz - 341 555 8104' },
  { id: 'cccccccc-cccc-cccc-cccc-000200000005', full_name: 'Cecilia Torres', dni: '31456789', phone: '341 555 3005', birth_date: '1974-10-18', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_B, obra_social: 'PAMI', numero_afiliado: 'PAMI-31456789', emergency_contact: 'Jorge Torres - 341 555 8105' },
  { id: 'cccccccc-cccc-cccc-cccc-000200000006', full_name: 'Andrés Flores', dni: '26567890', phone: '341 555 3006', birth_date: '1969-01-09', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_B, obra_social: 'IAPOS', numero_afiliado: 'IAPOS-26567890', emergency_contact: 'Rosa Flores - 341 555 8106' },
  { id: 'cccccccc-cccc-cccc-cccc-000200000007', full_name: 'Valeria Castro', dni: '32678901', phone: '341 555 3007', birth_date: '1987-04-27', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_B, obra_social: 'OSDE', numero_afiliado: 'OSDE-32678901', emergency_contact: 'Raúl Castro - 341 555 8107' },
  { id: 'cccccccc-cccc-cccc-cccc-000200000008', full_name: 'Gustavo Reyes', dni: '37789012', phone: '341 555 3008', birth_date: '1983-11-15', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_B, obra_social: 'Swiss Medical', numero_afiliado: 'SM-37789012', emergency_contact: 'Miriam Reyes - 341 555 8108' },

  // Clínica C (4 pacientes, pediatría, nacidos 2010-2020)
  { id: 'cccccccc-cccc-cccc-cccc-000300000002', full_name: 'Sofía Herrera', dni: '55123456', phone: '341 555 4002', birth_date: '2015-03-15', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_C, obra_social: 'OSDE', numero_afiliado: 'OSDE-55123456', emergency_contact: 'Mónica Herrera - 341 555 8202' },
  { id: 'cccccccc-cccc-cccc-cccc-000300000003', full_name: 'Tomás Morales', dni: '56234567', phone: '341 555 4003', birth_date: '2012-07-22', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_C, obra_social: 'IAPOS', numero_afiliado: 'IAPOS-56234567', emergency_contact: 'Diego Morales - 341 555 8203' },
  { id: 'cccccccc-cccc-cccc-cccc-000300000004', full_name: 'Emma Jiménez', dni: '57345678', phone: '341 555 4004', birth_date: '2018-11-08', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_C, obra_social: 'Swiss Medical', numero_afiliado: 'SM-57345678', emergency_contact: 'Claudia Jiménez - 341 555 8204' },
  { id: 'cccccccc-cccc-cccc-cccc-000300000005', full_name: 'Luca Vargas', dni: '58456789', phone: '341 555 4005', birth_date: '2010-05-30', biological_sex: 'Masculino', gender: 'Masculino', clinic_id: CLINIC_C, obra_social: 'Galeno', numero_afiliado: 'GAL-58456789', emergency_contact: 'Fernando Vargas - 341 555 8205' },

  // Clínica D (3 pacientes, ginecología, femenino, 1970-2005)
  { id: 'cccccccc-cccc-cccc-cccc-000400000002', full_name: 'Patricia Molina', dni: '18123456', phone: '341 555 5002', birth_date: '1975-08-12', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_D, obra_social: 'Swiss Medical', numero_afiliado: 'SM-18123456', emergency_contact: 'Hernán Molina - 341 555 8302' },
  { id: 'cccccccc-cccc-cccc-cccc-000400000003', full_name: 'Claudia Ramírez', dni: '24234567', phone: '341 555 5003', birth_date: '1988-04-25', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_D, obra_social: 'OSDE', numero_afiliado: 'OSDE-24234567', emergency_contact: 'Sergio Ramírez - 341 555 8303' },
  { id: 'cccccccc-cccc-cccc-cccc-000400000004', full_name: 'Florencia Ortiz', dni: '33456789', phone: '341 555 5004', birth_date: '1995-10-17', biological_sex: 'Femenino', gender: 'Femenino', clinic_id: CLINIC_D, obra_social: 'Galeno', numero_afiliado: 'GAL-33456789', emergency_contact: 'Marcelo Ortiz - 341 555 8304' },
]

async function loadHealthInsuranceMap() {
  const { data, error } = await supabase.from('health_insurances').select('id, name')
  if (error) throw error
  return new Map(data.map(hi => [hi.name, hi.id]))
}

export async function seedPatients() {
  const hiByName = await loadHealthInsuranceMap()

  const obraSocialesUsadas = new Set(
    [
      ...PATIENTS_WITH_AUTH.map(entry => PATIENTS_AUTH_EXTRA[entry.uuid]?.obra_social),
      ...EXTRA_PATIENTS.map(p => p.obra_social),
    ].filter(Boolean)
  )
  const sinMatch = [...obraSocialesUsadas].filter(name => !hiByName.has(name))
  if (sinMatch.length > 0) {
    throw new Error(
      `[seed] obra_social del seed sin match exacto en catálogo health_insurances: ${sinMatch.join(', ')}`
    )
  }

  let conFk = 0
  let sinCobertura = 0

  // FLUJO 1 — Pacientes con auth user
  for (const entry of PATIENTS_WITH_AUTH) {
    const uuid = entry.uuid
    const { full_name, email, password } = entry
    const clinic_id = CLINIC_NAME_TO_UUID[entry.clinic]
    const extra = PATIENTS_AUTH_EXTRA[uuid]

    if (!extra) throw new Error(`[seed] PATIENTS_AUTH_EXTRA falta para UUID ${uuid}`)

    const { error: authError } = await supabase.auth.admin.createUser({
      id: uuid,
      email,
      password,
      email_confirm: true,
      user_metadata: { role: 'PACIENTE', full_name },
    })

    if (authError) {
      const msg = authError.message?.toLowerCase() ?? ''
      if (!msg.includes('already') && !msg.includes('registered') && !msg.includes('exists')) {
        throw authError
      }
    }

    const health_insurance_id = extra.obra_social ? hiByName.get(extra.obra_social) : null
    if (health_insurance_id) conFk++
    else sinCobertura++

    const { error: profileError } = await supabase
      .from('profiles')
      .upsert(
        {
          id: uuid,
          user_id: uuid,
          full_name,
          role: 'PACIENTE',
          email,
          dni: extra.dni,
          phone: extra.phone,
          birth_date: extra.birth_date,
          biological_sex: extra.biological_sex,
          gender: extra.gender,
          clinic_id,
          accepted_terms: true,
          health_insurance_id,
        },
        { onConflict: 'id' }
      )
    if (profileError) throw profileError

    const nhc = `${initials(full_name)}-${extra.dni}`
    const { error: patientError } = await supabase
      .from('patients')
      .upsert(
        {
          id: uuid,
          nhc,
          emergency_contact: extra.emergency_contact,
          obra_social: extra.obra_social,
          numero_afiliado: extra.numero_afiliado,
          clinic_id,
        },
        { onConflict: 'id' }
      )
    if (patientError) throw patientError
  }

  log(`Patients (con auth): ${PATIENTS_WITH_AUTH.length}`)

  // FLUJO 2 — Pacientes pre-cargados sin auth
  for (const p of EXTRA_PATIENTS) {
    const slug = nameSlug(p.full_name)
    const health_insurance_id = p.obra_social ? hiByName.get(p.obra_social) : null
    if (health_insurance_id) conFk++
    else sinCobertura++

    const { error: profileError } = await supabase
      .from('profiles')
      .upsert(
        {
          id: p.id,
          user_id: null,
          full_name: p.full_name,
          role: 'PACIENTE',
          email: `${slug}@${DOMAIN}`,
          dni: p.dni,
          phone: p.phone,
          birth_date: p.birth_date,
          biological_sex: p.biological_sex,
          gender: p.gender,
          clinic_id: p.clinic_id,
          accepted_terms: false,
          health_insurance_id,
        },
        { onConflict: 'id' }
      )
    if (profileError) throw profileError

    const nhc = `${initials(p.full_name)}-${p.dni}`
    const { error: patientError } = await supabase
      .from('patients')
      .upsert(
        {
          id: p.id,
          nhc,
          emergency_contact: p.emergency_contact,
          obra_social: p.obra_social,
          numero_afiliado: p.numero_afiliado,
          clinic_id: p.clinic_id,
        },
        { onConflict: 'id' }
      )
    if (patientError) throw patientError
  }

  log(`Patients (pre-cargados): ${EXTRA_PATIENTS.length}`)
  log(`Coberturas: ${conFk} pacientes con FK, ${sinCobertura} sin cobertura, ${sinMatch.length} sin match`)
}
