import { supabase, CLINICS, daysFromToday, log } from './_shared.mjs'

// F-AGENDA-CONTROL.2 (D4-D6): feriados de prueba. Ids determinísticos (mismo
// criterio que 01b-locations.mjs) para que el upsert sea idempotente entre
// corridas. Offsets relativos a hoy (daysFromToday) para que el smoke de
// FAC.7 siga siendo válido sin importar cuándo se corra el seed.
//
// CLINIC_A (aaaa...0001) tiene al médico bbbb...0002 con
// reservation_max_days=30 (ver STAFF_EXTRA_DATA) — el feriado a +10 días
// prueba "feriado oculta el día" de forma aislada, bien dentro de la
// ventana. El feriado a +25 días da un segundo dato para el smoke de
// Calendario (FAC.6) navegando un mes adelante.
//
// CLINIC_C (aaaa...0003) tiene al médico bbbb...0009 con
// reservation_max_days=7 (ventana corta) — el feriado a +3 días prueba la
// interacción feriado + ventana ajustada en el mismo médico.
const HOLIDAYS = [
  { idSuffix: '01', clinicIndex: 0, offsetDays: 10, reason: 'Feriado de prueba (smoke F-AGENDA-CONTROL)' },
  { idSuffix: '02', clinicIndex: 0, offsetDays: 25, reason: 'Cierre por capacitación del staff' },
  { idSuffix: '03', clinicIndex: 2, offsetDays: 3, reason: 'Feriado puente (prueba)' },
]

export async function seedClinicHolidays() {
  const rows = HOLIDAYS.map((h) => ({
    id: `88888888-8888-8888-8888-0000000000${h.idSuffix}`,
    clinic_id: CLINICS[h.clinicIndex].id,
    holiday_date: daysFromToday(h.offsetDays),
    reason: h.reason,
  }))

  const { error } = await supabase
    .from('clinic_holidays')
    .upsert(rows, { onConflict: 'id' })

  if (error) throw error
  log(`Clinic holidays: ${rows.length} upserted`)
}
