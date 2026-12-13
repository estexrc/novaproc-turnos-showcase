import { supabase } from "./supabase.js";

// Bloques de agenda (day_of_week, location_id) de un médico. Usado tanto por
// Reservar.jsx (portal, con selección automática de fecha y filtro por lugar)
// como por RescheduleDialog.jsx (staff, sin filtro de lugar) para derivar los
// días habilitados del DatePicker. Lanza si la query falla — el llamador
// decide cómo mostrar el estado de error.
export async function fetchDoctorSchedules(doctorId) {
  const { data, error } = await supabase
    .from('schedules')
    .select('day_of_week, location_id')
    .eq('doctor_id', doctorId);
  if (error) throw error;
  return data || [];
}

export function validateDay(blocks) {
  const errors = blocks.map(() => '');
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].start_time >= blocks[i].end_time) {
      errors[i] = 'Inicio debe ser menor que fin';
    }
  }
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      if (blocks[i].start_time < blocks[j].end_time && blocks[j].start_time < blocks[i].end_time) {
        if (!errors[i]) errors[i] = 'Solapa con otro bloque';
        if (!errors[j]) errors[j] = 'Solapa con otro bloque';
      }
    }
  }
  return errors;
}

export function hasAnyError(schedule) {
  return Object.values(schedule).some((blocks) =>
    validateDay(blocks).some((err) => err !== '')
  );
}
