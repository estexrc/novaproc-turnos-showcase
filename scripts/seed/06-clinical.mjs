import { supabase, daysFromToday, log } from './_shared.mjs'

const CLINIC_A = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000001'
const CLINIC_B = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000002'
const CLINIC_C = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000003'
const CLINIC_D = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000004'

// F-HCD-VERT.2a: doctor Nutrición (bbbbbbbb-...-015, ver seed-credentials.json)
// y curva de mediciones para Paciente 1 (Clínica A), autor = este doctor.
const NUTRITION_DOCTOR_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-000000000015'
const NUTRITION_PATIENT_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-000000000011'

const NUTRITION_MEASUREMENTS = [
  {
    id: 'ffffffff-ffff-ffff-ffff-000000000001',
    offsetDays: -120,
    peso_kg: 92.0, talla_cm: 178,
    masa_muscular_kg: 34.2, masa_grasa_kg: 28.5, grasa_corporal_pct: 31.0,
    circ_cintura_cm: 104, circ_cadera_cm: 112, circ_brazo_cm: 33.0,
    notas: 'Primera consulta nutricional. Objetivo: descenso de peso gradual.',
  },
  {
    id: 'ffffffff-ffff-ffff-ffff-000000000002',
    offsetDays: -90,
    peso_kg: 89.4, talla_cm: 178,
    masa_muscular_kg: 34.5, masa_grasa_kg: 26.3, grasa_corporal_pct: 29.4,
    circ_cintura_cm: 101, circ_cadera_cm: 110, circ_brazo_cm: 32.5,
    notas: 'Buena adherencia al plan. Sin cambios en actividad física todavía.',
  },
  {
    id: 'ffffffff-ffff-ffff-ffff-000000000003',
    offsetDays: -60,
    peso_kg: 87.1, talla_cm: 178,
    masa_muscular_kg: 34.8, masa_grasa_kg: 24.6, grasa_corporal_pct: 28.2,
    circ_cintura_cm: 99, circ_cadera_cm: 109, circ_brazo_cm: 32.2,
    notas: 'Incorporó caminatas 3 veces por semana.',
  },
  {
    id: 'ffffffff-ffff-ffff-ffff-000000000004',
    offsetDays: -30,
    // Medición parcial: no se registró bioimpedancia completa esta vez.
    peso_kg: 85.6, talla_cm: 178,
    circ_cintura_cm: 97, circ_cadera_cm: 107.5, circ_brazo_cm: 31.8,
    notas: null,
  },
  {
    id: 'ffffffff-ffff-ffff-ffff-000000000005',
    offsetDays: -7,
    peso_kg: 84.2, talla_cm: 178,
    masa_muscular_kg: 35.3, masa_grasa_kg: 22.0, grasa_corporal_pct: 26.1,
    circ_cintura_cm: 95, circ_cadera_cm: 106.5, circ_brazo_cm: 31.5,
    notas: 'Buena evolución. Mantener plan actual.',
  },
]

// 10 pacientes con antecedentes (los que tienen consultations de los primeros 3 docs + owner1/2 turno 1)
const BACKGROUNDS = [
  // Clínica A — medico1 turnos 1-3
  {
    patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000011',
    clinic_id: CLINIC_A,
    personal_illnesses: 'HTA diagnosticada 2018. Sin diabetes.',
    allergies: 'Ibuprofeno (rash cutáneo)',
    chronic_meds: 'Enalapril 10mg/día',
    family_history: 'Padre con IAM a los 60 años',
    habits_smoking: 'Ex fumador (abandonó 2020)',
    habits_alcohol: 'Consumo ocasional',
    habits_physical: 'Caminatas 30 min, 3 veces/semana',
    habits_diet: 'Dieta hiposódica',
  },
  {
    patient_id: 'cccccccc-cccc-cccc-cccc-000100000002',
    clinic_id: CLINIC_A,
    personal_illnesses: 'Hipotiroidismo en tratamiento desde 2015.',
    allergies: 'Sin alergias conocidas',
    chronic_meds: 'Levotiroxina 75mcg/día',
    family_history: 'Madre con hipotiroidismo',
    habits_smoking: 'No fumador',
    habits_alcohol: 'No consume',
    habits_physical: 'Yoga 2 veces/semana',
    habits_diet: 'Sin restricciones',
  },
  {
    patient_id: 'cccccccc-cccc-cccc-cccc-000100000003',
    clinic_id: CLINIC_A,
    personal_illnesses: 'Asma leve intermitente. Rinitis alérgica estacional.',
    allergies: 'Polvo, ácaros. Penicilina (angioedema).',
    chronic_meds: 'Salbutamol inhalador PRN',
    family_history: 'Sin antecedentes relevantes',
    habits_smoking: 'No fumador',
    habits_alcohol: 'Consumo social moderado',
    habits_physical: 'Natación 2 veces/semana',
    habits_diet: 'Sin restricciones',
  },
  // Clínica B — medico3 turnos 1-3
  {
    patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000012',
    clinic_id: CLINIC_B,
    personal_illnesses: 'Lumbalgia crónica. Hernia discal L4-L5 (2021).',
    allergies: 'Dipirona (urticaria)',
    chronic_meds: 'Ibuprofeno PRN. Omeprazol 20mg/día (gastroprotección).',
    family_history: 'Padre con artrosis generalizada',
    habits_smoking: 'Fumadora (5 cig/día)',
    habits_alcohol: 'No consume',
    habits_physical: 'Kinesiología activa. Pilates 1 vez/semana.',
    habits_diet: 'Sin restricciones',
  },
  {
    patient_id: 'cccccccc-cccc-cccc-cccc-000200000002',
    clinic_id: CLINIC_B,
    personal_illnesses: 'Fractura de muñeca izquierda 2019 (resuelta). Sin patologías crónicas.',
    allergies: 'Sin alergias conocidas',
    chronic_meds: 'Sin medicación crónica',
    family_history: 'Sin antecedentes relevantes',
    habits_smoking: 'No fumador',
    habits_alcohol: 'Consumo social',
    habits_physical: 'Fútbol recreativo fines de semana',
    habits_diet: 'Sin restricciones',
  },
  {
    patient_id: 'cccccccc-cccc-cccc-cccc-000200000003',
    clinic_id: CLINIC_B,
    personal_illnesses: 'Psoriasis en placas (codos y rodillas). Artritis psoriásica leve.',
    allergies: 'Látex (dermatitis de contacto)',
    chronic_meds: 'Metotrexato 15mg semanal. Ácido fólico 5mg/semana.',
    family_history: 'Hermana con psoriasis',
    habits_smoking: 'No fumadora',
    habits_alcohol: 'Consumo mínimo',
    habits_physical: 'Caminatas diarias',
    habits_diet: 'Evita gluten (refiere mejoría)',
  },
  // Clínica C — owner1 turnos 1-3
  {
    patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000013',
    clinic_id: CLINIC_C,
    personal_illnesses: 'Sin patologías crónicas. Vacunación al día.',
    allergies: 'Sin alergias conocidas',
    chronic_meds: 'Sin medicación crónica',
    family_history: 'Sin antecedentes relevantes',
    habits_smoking: 'N/A (menor)',
    habits_alcohol: 'N/A (menor)',
    habits_physical: 'Deportes escolares',
    habits_diet: 'Lactancia materna hasta 18 meses. Alimentación variada.',
  },
  {
    patient_id: 'cccccccc-cccc-cccc-cccc-000300000002',
    clinic_id: CLINIC_C,
    personal_illnesses: 'Otitis media recurrente (3 episodios en 2 años). Amigdalectomía 2022.',
    allergies: 'Amoxicilina (rash)',
    chronic_meds: 'Sin medicación crónica',
    family_history: 'Madre con alergias respiratorias',
    habits_smoking: 'N/A (menor)',
    habits_alcohol: 'N/A (menor)',
    habits_physical: 'Ballet 2 veces/semana',
    habits_diet: 'Sin restricciones alimentarias',
  },
  // Clínica D — owner2 turnos 1-2
  {
    patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000014',
    clinic_id: CLINIC_D,
    personal_illnesses: 'SOP diagnosticado 2018. Tratamiento hormonal activo.',
    allergies: 'Sin alergias conocidas',
    chronic_meds: 'ACO (Yasmin). Metformina 500mg/día.',
    family_history: 'Madre con diabetes tipo 2',
    habits_smoking: 'No fumadora',
    habits_alcohol: 'No consume',
    habits_physical: 'Gym 3 veces/semana',
    habits_diet: 'Dieta baja en carbohidratos refinados',
  },
  {
    patient_id: 'cccccccc-cccc-cccc-cccc-000400000002',
    clinic_id: CLINIC_D,
    personal_illnesses: 'Menopausia quirúrgica (histerectomía 2015). Osteopenia leve.',
    allergies: 'Contraste yodado (nefropatía por contraste 2014)',
    chronic_meds: 'TRH (parches estradiol). Calcio + Vitamina D.',
    family_history: 'Madre con osteoporosis',
    habits_smoking: 'Exfumadora (abandonó 2010)',
    habits_alcohol: 'Consumo ocasional',
    habits_physical: 'Pilates y caminatas',
    habits_diet: 'Rica en calcio. Sin restricciones específicas.',
  },
]

// 8 de los 10 pacientes con medicación activa
const MEDICATIONS = [
  { patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000011', clinic_id: CLINIC_A, drug_name: 'Enalapril', dose: '10mg', frequency: '1 vez al día', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'cccccccc-cccc-cccc-cccc-000100000002', clinic_id: CLINIC_A, drug_name: 'Levotiroxina', dose: '75mcg', frequency: '1 vez al día en ayunas', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'cccccccc-cccc-cccc-cccc-000100000003', clinic_id: CLINIC_A, drug_name: 'Salbutamol inhalador', dose: '100mcg/puff, 2 puffs', frequency: 'A demanda', instructions: 'Inhalatoria', status: 'Activo' },
  { patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000012', clinic_id: CLINIC_B, drug_name: 'Omeprazol', dose: '20mg', frequency: '1 vez al día antes del desayuno', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000012', clinic_id: CLINIC_B, drug_name: 'Ibuprofeno', dose: '400mg', frequency: 'Cada 8h según dolor', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'cccccccc-cccc-cccc-cccc-000200000003', clinic_id: CLINIC_B, drug_name: 'Metotrexato', dose: '15mg', frequency: '1 vez por semana', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'cccccccc-cccc-cccc-cccc-000200000003', clinic_id: CLINIC_B, drug_name: 'Ácido Fólico', dose: '5mg', frequency: '1 vez por semana (día siguiente al MTX)', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000014', clinic_id: CLINIC_D, drug_name: 'Metformina', dose: '500mg', frequency: '1 vez al día con la cena', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000014', clinic_id: CLINIC_D, drug_name: 'Drospirenona/Etinilestradiol (Yasmin)', dose: '3mg/0.03mg', frequency: '1 comprimido diario (ciclo 21 días)', instructions: 'Oral', status: 'Activo' },
  { patient_id: 'cccccccc-cccc-cccc-cccc-000400000002', clinic_id: CLINIC_D, drug_name: 'Estradiol (parche)', dose: '50mcg/24h', frequency: 'Cambiar cada 3 días', instructions: 'Transdérmica', status: 'Activo' },
]

export async function seedClinical() {
  const { error: bgError } = await supabase
    .from('patient_backgrounds')
    .upsert(BACKGROUNDS, { onConflict: 'patient_id' })
  if (bgError) throw bgError

  // active_medications no tiene PK única natural — usamos upsert por patient_id+medication_name si hay constraint,
  // o insert ignorando duplicados. Como no hay onConflict claro, insertamos y toleramos duplicados en re-runs.
  const medRows = MEDICATIONS.map((m, i) => ({
    ...m,
    id: `eeeeeeee-cccc-cccc-cccc-${String(i + 1).padStart(12, '0')}`,
  }))

  const { error: medError } = await supabase
    .from('active_medications')
    .upsert(medRows, { onConflict: 'id', ignoreDuplicates: true })
  if (medError) throw medError

  // F-HCD-VERT.2a: curva de mediciones de Nutrición. imc es GENERATED en la
  // DB — nunca se incluye en el payload. created_at explícito y escalonado
  // (vía offsetDays) para poblar la curva histórica del paciente.
  const nutritionRows = NUTRITION_MEASUREMENTS.map(({ offsetDays, ...m }) => ({
    ...m,
    patient_id: NUTRITION_PATIENT_ID,
    clinic_id: CLINIC_A,
    doctor_id: NUTRITION_DOCTOR_ID,
    created_at: `${daysFromToday(offsetDays)}T09:00:00-03:00`,
  }))

  const { error: nutritionError } = await supabase
    .from('nutrition_measurements')
    .upsert(nutritionRows, { onConflict: 'id' })
  if (nutritionError) throw nutritionError

  const uniquePatients = new Set(BACKGROUNDS.map(b => b.patient_id)).size
  const uniqueMedPatients = new Set(MEDICATIONS.map(m => m.patient_id)).size
  log(
    `Clinical data: ${uniquePatients} backgrounds, ${MEDICATIONS.length} medications, ` +
    `${NUTRITION_MEASUREMENTS.length} nutrition_measurements upserted`
  )
}
