import { supabase } from './supabase.js';
import { debugLog } from './utils.js';
import { captureBusinessEvent } from './sentry.js';

/**
 * Motor de Reservas Nova (Fuente de Verdad: Tabla 'schedules')
 * Sincronizado con la lógica del Panel del Administrador.
 *
 * @param {string} doctorId
 * @param {string} dateStr
 * @param {string} clinicId - solo guard de presencia (línea siguiente). Desde el fix
 *   post-smoke FTD.5 S4 (D18) el scope de clínica de la query de ocupados lo deriva
 *   server-side el RPC get_occupied_slots a partir del caller — este parámetro quedó
 *   vestigial para ese propósito. Se conserva sin limpiar (tech-debt post-feature,
 *   ver docs/features/active/F-TURNO-DUR.md §0) para no tocar la firma de los 2
 *   call-sites (Reservar.jsx, Turnos.jsx) fuera del alcance de este fix puntual.
 * @param {number|null} durationMinutes - null: cada inicio usa el slot_duration de SU bloque
 *   (comportamiento "1 slot", default). Explícito: esa duración se aplica a todos los
 *   candidatos, sin cambiar la grilla de inicios (que sigue anclada al slot_duration del
 *   bloque — D1/D2/D4 de F-TURNO-DUR, la grilla es de "1 slot"; la duración explícita solo
 *   decide cuántos slots contiguos ocupa cada candidato).
 * @param {string|null} locationId - F-LOCATIONS FLOC.5 (D3): si viene, el descarte por
 *   lugar ocurre ACÁ (server-side, dentro del motor), nunca client-side post-fetch —
 *   solo se leen/consideran los bloques de `schedules` de ese location_id. `null`/`undefined`
 *   (default): sin filtro, comportamiento idéntico al de antes de F-LOCATIONS.
 * @param {{maxDate?: string|null, disabledDates?: string[]}} [patientWindow] - F-AGENDA-CONTROL
 *   D7/FAC.5: defensa en profundidad SOLO para el portal paciente (Reservar.jsx). `maxDate`
 *   (ISO "YYYY-MM-DD") = ventana del médico (doctors.reservation_max_days ya resuelta a
 *   fecha por el caller); `disabledDates` = feriados de la clínica (ISO). Ninguno de los
 *   callers de staff (Turnos.jsx, RescheduleDialog.jsx) los pasa — D2: staff sin límite,
 *   así que para ellos este parámetro queda `{}` y no cambia nada del comportamiento
 *   actual. La barrera real es el trigger server `trg_appointment_patient_window`
 *   (PACIENTE-only); esto es solo para no ofrecer en la UI lo que el trigger rechazaría.
 * @returns {Promise<{time: string, location_id: string|null}[]>} F-LOCATIONS FLOC.4 —
 *   antes `string[]`. Cada slot hereda el location_id de su bloque de origen; ver D10
 *   para el tie-break cuando dos bloques distintos generan el mismo horario de inicio.
 */
export async function generateAvailableSlots(doctorId, dateStr, clinicId, durationMinutes = null, locationId = null, { maxDate = null, disabledDates = null } = {}) {
  if (!clinicId) throw new Error('generateAvailableSlots: clinicId is required');
  if (!doctorId || !dateStr) return [];

  // F-AGENDA-CONTROL D7: defensa en profundidad. Comparación de strings ISO
  // (YYYY-MM-DD ordena lexicográficamente igual que cronológicamente) — nunca
  // toISOString/Date para comparar fechas de negocio.
  if (maxDate && dateStr > maxDate) return [];
  if (disabledDates && disabledDates.includes(dateStr)) return [];

  const dateObj = new Date(dateStr + "T00:00:00");
  const dayOfWeek = dateObj.getDay(); // 0-6 (0=Domingo, 1=Lunes)

  debugLog(`[Agenda] Doctor: ${doctorId}, Día: ${dayOfWeek} (${dateStr})`);

  // 1. Consultar la tabla 'schedules' que ya funciona en Administracion
  let scheduleQuery = supabase
    .from('schedules')
    .select('start_time, end_time, slot_duration, location_id')
    .eq('doctor_id', doctorId) // Usamos el ID interno de doctors (77024433...)
    .eq('day_of_week', dayOfWeek);
  if (locationId) scheduleQuery = scheduleQuery.eq('location_id', locationId);
  const { data: scheduleRows, error: scheduleError } = await scheduleQuery;

  // Error real de query (red/RLS): propagar para que el caller (con su try/catch)
  // muestre estado de error. NO colapsar en [] — eso oculta el fallo como "sin agenda".
  if (scheduleError) {
    throw scheduleError;
  }

  // 0 filas = el médico no atiende ese día. Empty legítimo, no es error.
  if (!scheduleRows || scheduleRows.length === 0) {
    debugLog(`[Nova Alerta] No hay horarios configurados en 'schedules' para el doctor ${doctorId} y dia ${dayOfWeek}`);
    return [];
  }

  // 2. Buscar turnos ya reservados (Crucial para no ofrecer turnos que se solapen).
  //    Mismo criterio que antes (neq CANCELADO): BLOCKED y sobreturnos siguen contando
  //    como ocupación, sin distinción especial.
  //    Vía RPC SECURITY DEFINER (get_occupied_slots) en vez de SELECT directo sobre
  //    'appointments': bajo sesión PACIENTE, RLS solo deja ver turnos propios y la
  //    ocupación de otros pacientes se filtraba en silencio (fix post-smoke FTD.5 S4,
  //    D18 — ver docs/features/active/F-TURNO-DUR.md §7). El RPC deriva el clinic_id
  //    del caller server-side y expone solo start_time/duration_minutes, sin PHI de
  //    terceros. Funciona igual para staff y paciente — un solo camino.
  const { data: booked, error: bookedError } = await supabase
    .rpc('get_occupied_slots', { p_doctor_id: doctorId, p_date: dateStr });

  // Error de query: propagar en vez de calcular slots sobre datos de reservas incompletos.
  if (bookedError) {
    throw bookedError;
  }

  // Intervalos ocupados [start, start+duration) en minutos del día. Fallback defensivo si
  // duration_minutes viene null/undefined (p. ej. entorno sin la migración de F-TURNO-DUR):
  // se usa el slot_duration del bloque contenedor de ese start_time, o 30.
  const occupied = (booked || []).map(b => {
    const start = timeToMinutes(b.start_time);
    const duration = b.duration_minutes ?? fallbackDuration(start, scheduleRows);
    return { start, end: start + duration };
  });

  // 3. Generar candidatos por bloque (mañana/tarde/etc., por si tienen slot_duration distinto)
  //    y filtrar por resta de intervalos: un inicio S se ofrece si [S, S+D) entra en el
  //    bloque que lo generó (D2: no cruza bloques) y no solapa ningún intervalo ocupado.
  //    Cada candidato conserva el location_id de SU bloque de origen (F-LOCATIONS D3.3).
  const candidatesByStart = new Map();
  for (const block of scheduleRows) {
    const gridStep = block.slot_duration || 30;
    const blockStartMins = timeToMinutes(block.start_time);
    const blockEndMins = timeToMinutes(block.end_time);
    const rawStarts = generateSlotsFromRange(block.start_time, block.end_time, gridStep);
    for (const startStr of rawStarts) {
      if (!candidatesByStart.has(startStr)) candidatesByStart.set(startStr, []);
      candidatesByStart.get(startStr).push({
        gridStep,
        blockEndMins,
        blockStartMins,
        blockStartTime: block.start_time,
        location_id: block.location_id ?? null,
      });
    }
  }

  let availableSlots = [...candidatesByStart.keys()].sort().map(startStr => {
    const startMins = timeToMinutes(startStr);
    const entries = candidatesByStart.get(startStr);
    const eligible = entries.filter(({ gridStep, blockEndMins }) => {
      const effectiveDuration = durationMinutes ?? gridStep;
      if (startMins + effectiveDuration > blockEndMins) return false;
      return !occupied.some(occ => startMins < occ.end && occ.start < startMins + effectiveDuration);
    });
    if (eligible.length === 0) return null;

    // D10: dos bloques de lugares distintos pueden generar el mismo horario de
    // inicio solo con agenda corrupta (guardar_agenda_medico ya rechaza solapes
    // server-side desde FLOC.1) — tie-break determinístico: gana el bloque de
    // start_time más temprano, el slot hereda SU location_id. Defensa en
    // profundidad para datos legacy; warning a Sentry sin PHI (solo doctor_id,
    // fecha y los horarios de bloque involucrados).
    eligible.sort((a, b) => a.blockStartMins - b.blockStartMins);
    if (eligible.length > 1) {
      captureBusinessEvent(
        'generateAvailableSlots: overlapping schedule blocks produced the same start time (tie-break applied)',
        'warning',
        { doctorId, date: dateStr, start: startStr, blockStarts: eligible.map(e => e.blockStartTime) }
      );
    }

    return { time: startStr, location_id: eligible[0].location_id };
  }).filter(Boolean);

  // 4. Bloqueo de Horarios Pasados (Si hoy es la fecha seleccionada)
  const today = new Date();
  const selectedDateObj = new Date(dateStr + "T00:00:00");

  if (selectedDateObj.toDateString() === today.toDateString()) {
    const currentMins = today.getHours() * 60 + today.getMinutes();
    const GRACE_PERIOD = 30; // 30 min de margen

    availableSlots = availableSlots.filter(slot => {
      const [h, m] = slot.time.split(':').map(Number);
      const slotMins = h * 60 + m;
      return slotMins >= (currentMins + GRACE_PERIOD);
    });
  }

  return availableSlots;
}

/**
 * Generador de bloques HH:mm
 */
export function generateSlotsFromRange(startTime, endTime, durationMinutes) {
  if (!startTime || !endTime) return [];
  const [startH, startM] = startTime.split(':').map(Number);
  const [endH, endM] = endTime.split(':').map(Number);
  
  let currentMins = startH * 60 + startM;
  const endMins = endH * 60 + endM;
  
  const slots = [];
  while (currentMins + durationMinutes <= endMins) {
    const h = Math.floor(currentMins / 60).toString().padStart(2, '0');
    const m = (currentMins % 60).toString().padStart(2, '0');
    slots.push(`${h}:${m}`);
    currentMins += durationMinutes;
  }
  return slots;
}

function timeToMinutes(timeStr) {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

// Duración de respaldo para una reserva sin duration_minutes (entorno sin la migración de
// F-TURNO-DUR): el slot_duration del bloque de 'schedules' que contiene ese start_time, o 30.
function fallbackDuration(startMins, scheduleRows) {
  const containingBlock = scheduleRows.find(block => {
    const blockStart = timeToMinutes(block.start_time);
    const blockEnd = timeToMinutes(block.end_time);
    return startMins >= blockStart && startMins < blockEnd;
  });
  return containingBlock ? (containingBlock.slot_duration || 30) : 30;
}
