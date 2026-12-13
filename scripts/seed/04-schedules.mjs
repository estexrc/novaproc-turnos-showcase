import { supabase, log } from './_shared.mjs'

const CLINIC_A = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000001'
const CLINIC_B = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000002'
const CLINIC_C = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000003'
const CLINIC_D = 'aaaaaaaa-aaaa-aaaa-aaaa-000000000004'

// day_of_week: 0=Dom, 1=Lun, 2=Mar, 3=Mié, 4=Jue, 5=Vie, 6=Sáb

function schedUUID(doctorIdx, blockIdx) {
  return `dddddddd-dddd-dddd-dddd-${String(doctorIdx).padStart(4, '0')}${String(blockIdx).padStart(8, '0')}`
}

function fullWeekBlocks(doctorId, doctorIdx, clinicId) {
  const rows = []
  let block = 1
  // Lunes a Viernes (1-5), 2 bloques por día
  for (let day = 1; day <= 5; day++) {
    rows.push({
      id: schedUUID(doctorIdx, block++),
      doctor_id: doctorId,
      day_of_week: day,
      start_time: '08:00',
      end_time: '13:00',
      slot_duration: 30,
      is_active: true,
      clinic_id: clinicId,
    })
    rows.push({
      id: schedUUID(doctorIdx, block++),
      doctor_id: doctorId,
      day_of_week: day,
      start_time: '14:00',
      end_time: '19:00',
      slot_duration: 30,
      is_active: true,
      clinic_id: clinicId,
    })
  }
  return rows // 10 filas
}

export async function seedSchedules() {
  const rows = []

  // medico1 (uuid 002, Cardiología, clínica A) — índice 1
  rows.push(...fullWeekBlocks('bbbbbbbb-bbbb-bbbb-bbbb-000000000002', 1, CLINIC_A))

  // medico2 (uuid 003, Clínica Médica, clínica A) — índice 2
  rows.push(...fullWeekBlocks('bbbbbbbb-bbbb-bbbb-bbbb-000000000003', 2, CLINIC_A))

  // medico3 (uuid 006, Traumatología, clínica B) — índice 3
  rows.push(...fullWeekBlocks('bbbbbbbb-bbbb-bbbb-bbbb-000000000006', 3, CLINIC_B))

  // medico4 (uuid 007, Dermatología, clínica B) — índice 4
  rows.push(...fullWeekBlocks('bbbbbbbb-bbbb-bbbb-bbbb-000000000007', 4, CLINIC_B))

  // owner1 (uuid 009, Pediatría, clínica C) — índice 5
  // Lunes/Miércoles/Viernes, 2 bloques: 09-13 y 16-19
  let block5 = 1
  for (const day of [1, 3, 5]) {
    rows.push({
      id: schedUUID(5, block5++),
      doctor_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000009',
      day_of_week: day,
      start_time: '09:00',
      end_time: '13:00',
      slot_duration: 30,
      is_active: true,
      clinic_id: CLINIC_C,
    })
    rows.push({
      id: schedUUID(5, block5++),
      doctor_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000009',
      day_of_week: day,
      start_time: '16:00',
      end_time: '19:00',
      slot_duration: 30,
      is_active: true,
      clinic_id: CLINIC_C,
    })
  }

  // owner2 (uuid 010, Ginecología, clínica D) — índice 6
  // Martes/Jueves, 1 bloque: 10-14
  let block6 = 1
  for (const day of [2, 4]) {
    rows.push({
      id: schedUUID(6, block6++),
      doctor_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000010',
      day_of_week: day,
      start_time: '10:00',
      end_time: '14:00',
      slot_duration: 30,
      is_active: true,
      clinic_id: CLINIC_D,
    })
  }

  // medico5 (uuid 015, Nutrición, clínica A) — índice 7
  // T-BACKUP-REGIMEN.3c: 06-clinical.mjs lo usa como autor de
  // nutrition_measurements pero no tenía agenda, y el assert [10] del smoke
  // ("médicos sin agenda" = 0) quedaba en rojo.
  // Perfil de consultorio de nutrición: Martes/Jueves, 2 bloques: 09-13 y 15-18.
  let block7 = 1
  for (const day of [2, 4]) {
    rows.push({
      id: schedUUID(7, block7++),
      doctor_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000015',
      day_of_week: day,
      start_time: '09:00',
      end_time: '13:00',
      slot_duration: 30,
      is_active: true,
      clinic_id: CLINIC_A,
    })
    rows.push({
      id: schedUUID(7, block7++),
      doctor_id: 'bbbbbbbb-bbbb-bbbb-bbbb-000000000015',
      day_of_week: day,
      start_time: '15:00',
      end_time: '18:00',
      slot_duration: 30,
      is_active: true,
      clinic_id: CLINIC_A,
    })
  }

  const { error } = await supabase
    .from('schedules')
    .upsert(rows, { onConflict: 'id' })

  if (error) throw error
  log(`Schedules: ${rows.length} upserted`)
}
