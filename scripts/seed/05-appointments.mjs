import { supabase, daysFromToday, log } from './_shared.mjs'

const CLINIC_A = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000001'
const CLINIC_B = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000002'
const CLINIC_C = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000003'
const CLINIC_D = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000004'

const PATIENTS_A = [
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000011',
  'cccccccc-cccc-cccc-cccc-000100000002',
  'cccccccc-cccc-cccc-cccc-000100000003',
  'cccccccc-cccc-cccc-cccc-000100000004',
  'cccccccc-cccc-cccc-cccc-000100000005',
  'cccccccc-cccc-cccc-cccc-000100000006',
  'cccccccc-cccc-cccc-cccc-000100000007',
  'cccccccc-cccc-cccc-cccc-000100000008',
]

const PATIENTS_B = [
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000012',
  'cccccccc-cccc-cccc-cccc-000200000002',
  'cccccccc-cccc-cccc-cccc-000200000003',
  'cccccccc-cccc-cccc-cccc-000200000004',
  'cccccccc-cccc-cccc-cccc-000200000005',
  'cccccccc-cccc-cccc-cccc-000200000006',
  'cccccccc-cccc-cccc-cccc-000200000007',
  'cccccccc-cccc-cccc-cccc-000200000008',
]

const PATIENTS_C = [
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000013',
  'cccccccc-cccc-cccc-cccc-000300000002',
  'cccccccc-cccc-cccc-cccc-000300000003',
  'cccccccc-cccc-cccc-cccc-000300000004',
  'cccccccc-cccc-cccc-cccc-000300000005',
]

const PATIENTS_D = [
  'bbbbbbbb-bbbb-bbbb-bbbb-000000000014',
  'cccccccc-cccc-cccc-cccc-000400000002',
  'cccccccc-cccc-cccc-cccc-000400000003',
  'cccccccc-cccc-cccc-cccc-000400000004',
]

// 6 médicos: [idx, uuid, clinic_id, patients, price]
const DOCTORS = [
  { idx: 1, id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000002', clinic_id: CLINIC_A, patients: PATIENTS_A.slice(0, 7), price: 12000 },
  { idx: 2, id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000003', clinic_id: CLINIC_A, patients: [PATIENTS_A[7], ...PATIENTS_A.slice(0, 6)], price: 8000 },
  { idx: 3, id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000006', clinic_id: CLINIC_B, patients: PATIENTS_B.slice(0, 7), price: 10000 },
  { idx: 4, id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000007', clinic_id: CLINIC_B, patients: [PATIENTS_B[7], ...PATIENTS_B.slice(0, 6)], price: 9000 },
  { idx: 5, id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000009', clinic_id: CLINIC_C, patients: PATIENTS_C, price: 7000 },
  { idx: 6, id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000010', clinic_id: CLINIC_D, patients: PATIENTS_D, price: 11000 },
]

// 7 turnos por médico
const TURN_TEMPLATES = [
  { turnIdx: 1, offsetDays: -7,  status: 'ATENDIDO',   startTime: '09:00', notes: 'Consulta de rutina' },
  { turnIdx: 2, offsetDays: -14, status: 'ATENDIDO',   startTime: '10:00', notes: 'Control mensual' },
  { turnIdx: 3, offsetDays: -21, status: 'ATENDIDO',   startTime: '11:00', notes: 'Evaluación clínica' },
  { turnIdx: 4, offsetDays: -3,  status: 'CANCELADO',  startTime: '09:30', notes: null },
  { turnIdx: 5, offsetDays: -5,  status: 'FALTÓ',      startTime: '14:00', notes: null },
  { turnIdx: 6, offsetDays: 2,   status: 'CONFIRMADO', startTime: '08:30', notes: null },
  { turnIdx: 7, offsetDays: 5,   status: 'CONFIRMADO', startTime: '15:00', notes: null },
]

// Pool de datos clínicos para consultations (rotado por índice)
const CONSULT_POOL = [
  { height: '175', weight: '78', blood_pressure: '120/80', heart_rate: '72', reason: 'Dolor torácico leve', evo: 'ECG normal. Se indica Holter ambulatorio. Control en 2 semanas.' },
  { height: '168', weight: '65', blood_pressure: '118/76', heart_rate: '68', reason: 'Control cardiológico anual', evo: 'Sin novedades. Laboratorio dentro de parámetros. Continuar tratamiento actual.' },
  { height: '182', weight: '90', blood_pressure: '135/88', heart_rate: '80', reason: 'HTA en seguimiento', evo: 'Ajuste de dosis Enalapril 10mg. Control en 30 días. Dieta hiposódica reforzada.' },
  { height: '160', weight: '58', blood_pressure: '115/75', heart_rate: '65', reason: 'Consulta preventiva', evo: 'Laboratorio solicitado. Vacuna antigripal aplicada. Sin hallazgos patológicos.' },
  { height: '170', weight: '72', blood_pressure: '122/82', heart_rate: '74', reason: 'Dolor lumbar crónico', evo: 'Kinesiología indicada 10 sesiones. RX columbar solicitada. AINE por 5 días.' },
  { height: '155', weight: '55', blood_pressure: '110/70', heart_rate: '70', reason: 'Revisión dermatológica', evo: 'Lesión pigmentada benigna confirmada. Protección solar SPF50 indicada. Control en 6 meses.' },
  { height: '78', weight: '14', blood_pressure: '90/60', heart_rate: '110', reason: 'Fiebre y catarro de vías altas', evo: 'Amoxicilina 250mg/5ml, 1 dosis cada 8h por 7 días. Control si persiste fiebre.' },
  { height: '92', weight: '18', blood_pressure: '92/62', heart_rate: '105', reason: 'Control pediátrico de rutina', evo: 'Peso y talla en percentil 50. Desarrollo psicomotor acorde. Vacuna VHA completada.' },
  { height: '163', weight: '62', blood_pressure: '112/72', heart_rate: '69', reason: 'Control ginecológico anual', evo: 'PAP realizado. Ecografía pélvica solicitada. DIU en posición correcta.' },
  { height: '158', weight: '60', blood_pressure: '116/74', heart_rate: '71', reason: 'Seguimiento tratamiento hormonal', evo: 'Análisis hormonales dentro de rango. Continuar ACO. Control trimestral.' },
  { height: '172', weight: '80', blood_pressure: '118/78', heart_rate: '76', reason: 'Esguince tobillo derecho', evo: 'RX descarta fractura. Inmovilización funcional 10 días. Hielo local. AINEs.' },
]

function apptUUID(docIdx, turnIdx) {
  return `eeeeeeee-eeee-eeee-eeee-${String(docIdx).padStart(4, '0')}${String(turnIdx).padStart(8, '0')}`
}

function consultUUID(docIdx, turnIdx) {
  return `ffffffff-ffff-ffff-ffff-${String(docIdx).padStart(4, '0')}${String(turnIdx).padStart(8, '0')}`
}

export async function seedAppointments() {
  const appointments = []
  const consultations = []

  for (const doc of DOCTORS) {
    for (const turn of TURN_TEMPLATES) {
      const patientId = doc.patients[turn.turnIdx % doc.patients.length]
      const apptId = apptUUID(doc.idx, turn.turnIdx)

      appointments.push({
        id: apptId,
        doctor_id: doc.id,
        patient_id: patientId,
        appointment_date: daysFromToday(turn.offsetDays),
        start_time: turn.startTime,
        status: turn.status,
        notes: turn.notes,
        price: doc.price,
        clinic_id: doc.clinic_id,
      })

      if (turn.status === 'ATENDIDO') {
        const poolEntry = CONSULT_POOL[(doc.idx * 3 + turn.turnIdx) % CONSULT_POOL.length]
        consultations.push({
          id: consultUUID(doc.idx, turn.turnIdx),
          appointment_id: apptId,
          patient_id: patientId,
          doctor_id: doc.id,
          height: poolEntry.height,
          weight: poolEntry.weight,
          blood_pressure: poolEntry.blood_pressure,
          heart_rate: poolEntry.heart_rate,
          reason_for_visit: poolEntry.reason,
          evolution_notes: poolEntry.evo,
          is_private: false,
          clinic_id: doc.clinic_id,
        })
      }
    }
  }

  const { error: apptError } = await supabase
    .from('appointments')
    .upsert(appointments, { onConflict: 'id' })
  if (apptError) throw apptError

  const { error: consultError } = await supabase
    .from('consultations')
    .upsert(consultations, { onConflict: 'id', ignoreDuplicates: true })
  if (consultError) throw consultError

  log(
    `Appointments: ${appointments.length} upserted, Consultations: ${consultations.length} inserted`
  )
}
