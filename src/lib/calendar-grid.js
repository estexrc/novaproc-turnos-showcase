import { generateSlotsFromRange } from './slots.js';
import { formatDateLocal } from './utils.js';

/**
 * Capa pura de la grilla del Calendario (F-CAL-SLOTS).
 *
 * Sin acceso a Supabase, sin `Date.now()` interno: el "ahora" se inyecta como
 * parámetro `nowAR` para que las funciones sean deterministas y testeables.
 *
 * El matching de turnos usa CONTENCIÓN de intervalo (no exact-match): encarna el
 * candado de F-BUG8 (Bug #29). Ningún turno del día se descarta — o cae en el slot
 * que lo contiene, o se deriva a `huerfanos`.
 */

const AR_TZ = 'America/Argentina/Buenos_Aires';

// Minutos desde 00:00. Tolera "HH:MM" y "HH:MM:SS".
function toMin(t) {
  const [h, m] = t.split(':');
  return parseInt(h, 10) * 60 + parseInt(m, 10);
}

// Representa `date` como wall-clock de Buenos Aires en formato "YYYY-MM-DDTHH:MM".
// Comparar estas cadenas lexicográficamente equivale a comparar instantes, porque
// todos los campos son numéricos y zero-padded.
function arWallClock(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: AR_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Bloques visibles de un médico para un día dado.
 *
 * @param {Array} schedules filas de `schedules`: { id, day_of_week, is_active, start_time, end_time, slot_duration, location_id }
 * @param {number} dayOfWeek 0..6 (0=Domingo)
 * @param {string} dateStr "YYYY-MM-DD"
 * @param {Date} [nowAR] instante "ahora" (default new Date())
 * @returns {Array} [{ id, start, end, slot_duration, location_id, slots: [{ time, isPast, location_id }] }] ordenado por start
 */
export function buildDayBlocks(schedules, dayOfWeek, dateStr, nowAR = new Date()) {
  if (!schedules || schedules.length === 0) return [];

  const nowStr = arWallClock(nowAR);

  return schedules
    .filter(s => s.day_of_week === dayOfWeek && s.is_active === true)
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .map(s => {
      const duration = s.slot_duration || 30;
      const locationId = s.location_id ?? null;
      const slots = generateSlotsFromRange(s.start_time, s.end_time, duration).map(time => ({
        time,
        isPast: `${dateStr}T${time}` < nowStr,
        location_id: locationId,
      }));
      return {
        id: s.id,
        start: s.start_time.slice(0, 5),
        end: s.end_time.slice(0, 5),
        slot_duration: duration,
        location_id: locationId,
        slots,
      };
    });
}

/**
 * Fechas (YYYY-MM-DD) de la semana Lun-Vie que contiene `currentDate`.
 *
 * El inicio de semana se ancla en LUNES (cdow: Dom→6, resto getDay()-1) y se
 * recortan 5 offsets Lun-Vie (F-CAL-WEEKDAYS). Toda la aritmética es LOCAL y cada
 * fecha se serializa con `formatDateLocal` (NO `toISOString`): serializar en UTC
 * corría el día +1 cuando `currentDate` llevaba hora local ≥21:00 en AR (UTC-3),
 * desalineando etiquetas (sábado intruso, lunes oculto) y la grilla.
 *
 * @param {Date} currentDate fecha de referencia (cualquier hora del día)
 * @returns {string[]} 5 fechas "YYYY-MM-DD", de Lunes a Viernes
 */
export function buildWeekDates(currentDate) {
  const cdow = currentDate.getDay() === 0 ? 6 : currentDate.getDay() - 1;
  const sow = new Date(currentDate);
  sow.setDate(currentDate.getDate() - cdow);
  return [0, 1, 2, 3, 4].map(i => {
    const d = new Date(sow);
    d.setDate(sow.getDate() + i);
    return formatDateLocal(d);
  });
}

/**
 * Unión ordenada de las horas únicas de los 7 días (eje vertical de Semana).
 *
 * @param {Array} blocksPorDia array de 7 (output de buildDayBlocks por día)
 * @returns {string[]} "HH:MM" únicos y ordenados asc
 */
export function buildWeekHoursUnion(blocksPorDia) {
  const set = new Set();
  for (const blocks of blocksPorDia || []) {
    for (const b of blocks || []) {
      for (const slot of b.slots) set.add(slot.time);
    }
  }
  return [...set].sort();
}

/**
 * Cuenta cuántos tiempos de `rowTimes` (ordenados asc, "HH:MM") caen en
 * `[startTime, endMin)` — usado para traducir un intervalo real a cantidad de
 * FILAS de una grilla dada (F-TURNO-DUR/FTD.4). Nunca cuenta por
 * duración/slot_duration: una grilla puede tener filas de otro día intercaladas
 * (unión semanal con granularidad heterogénea entre días) y ese conteo daría mal
 * el span. `startTime` debe ser uno de los valores de `rowTimes` (la fila de
 * inicio, ya snapeada por contención); si no aparece, devuelve 1 (defensivo).
 *
 * @param {string[]} rowTimes tiempos "HH:MM" ordenados asc
 * @param {string} startTime "HH:MM" fila de inicio
 * @param {number} endMin minutos desde 00:00 donde termina la cobertura visible
 * @returns {number} filas cubiertas, incluida la de inicio (mínimo 1)
 */
export function countCoveredRows(rowTimes, startTime, endMin) {
  const startIdx = rowTimes.indexOf(startTime);
  if (startIdx === -1) return 1;
  let count = 1;
  for (let i = startIdx + 1; i < rowTimes.length; i++) {
    if (toMin(rowTimes[i]) >= endMin) break;
    count++;
  }
  return count;
}

/**
 * Asocia turnos a slots por CONTENCIÓN de intervalo y calcula spanning por
 * duración (F-TURNO-DUR/FTD.4).
 *
 * Un turno cae en el slot S del bloque B si:
 *   toMin(S.time) <= toMin(t.hora) < toMin(S.time) + B.slot_duration
 *
 * Los turnos sin slot contenedor (fuera de horario o en gaps entre bloques) van a
 * `huerfanos`: nunca se descartan. Los turnos con `es_sobreturno: true` van SIEMPRE
 * a `huerfanos`, coincida o no su hora con un slot de la grilla (D19) — la grilla
 * representa solo la agenda planificada.
 *
 * El slot de inicio de cada turno recibe además:
 * - `spanCells`: cantidad de slots DE ESE MISMO BLOQUE cubiertos por
 *   `[t.hora, t.hora + duration)` (duración real, nunca conteo por
 *   `duración/slot_duration` — respeta la heterogeneidad intra-día entre bloques,
 *   D2: un turno nunca cruza de bloque).
 * - `endMin`: minutos desde 00:00 donde termina la cobertura visible, acotada al
 *   fin del bloque contenedor. Huérfano parcial (D7/caso 12 — recorte
 *   retroactivo de agenda): si el bloque fue recortado después de crear el
 *   turno, `endMin` no pasa del fin real del bloque, así que el span nunca
 *   genera celdas fantasma; el excedente simplemente no se cubre. Los
 *   consumidores (Día/Semana) usan `endMin` con `countCoveredRows` sobre su
 *   propio eje de filas (el bloque para Día, la unión semanal para Semana).
 *
 * Cada slot cubierto por continuación (no es el de inicio, pero cae dentro del
 * span) se marca con `covered: true` — no debe renderizar contenido propio ni
 * ofrecer alta (contrato de render de Calendario.jsx).
 *
 * @param {Array} blocks output de buildDayBlocks
 * @param {Array} turnos array con { fecha, hora, duration_minutes?, ... }
 * @param {string} dateStr "YYYY-MM-DD"
 * @returns {{ blocks: Array, huerfanos: Array }} bloques con cada slot enriquecido
 *   con `turnos: [...]` (ordenados por hora) + huérfanos (ordenados por hora)
 */
export function matchTurnosToBlocks(blocks, turnos, dateStr) {
  const delDia = (turnos || [])
    .filter(t => t.fecha === dateStr)
    .sort((a, b) => toMin(a.hora) - toMin(b.hora));

  // Clonar bloques/slots agregando `turnos: []` sin mutar la entrada.
  const outBlocks = (blocks || []).map(b => ({
    ...b,
    slots: b.slots.map(s => ({ ...s, turnos: [], covered: false })),
  }));

  const huerfanos = [];

  for (const t of delDia) {
    // D19: un sobreturno nunca ocupa una celda de grilla, aunque su hora
    // coincida con un slot — siempre se deriva a "Fuera de horario", antes
    // de calcular contención/span, para que no compita por celdas con la
    // agenda planificada.
    if (t.es_sobreturno) {
      huerfanos.push(t);
      continue;
    }

    const tMin = toMin(t.hora);
    let targetBlock = null;
    let startIdx = -1;
    for (const b of outBlocks) {
      const idx = b.slots.findIndex(s => {
        const sMin = toMin(s.time);
        return sMin <= tMin && tMin < sMin + b.slot_duration;
      });
      if (idx !== -1) {
        targetBlock = b;
        startIdx = idx;
        break;
      }
    }
    if (!targetBlock) {
      huerfanos.push(t);
      continue;
    }

    const startSlot = targetBlock.slots[startIdx];
    startSlot.turnos.push(t);

    const duration = t.duration_minutes || targetBlock.slot_duration;
    const blockEndMin = toMin(targetBlock.end);
    const endMin = Math.min(tMin + duration, blockEndMin);
    const rowTimes = targetBlock.slots.map(s => s.time);
    const span = countCoveredRows(rowTimes, startSlot.time, endMin);

    // Si ya hay otro turno arrancando en el mismo slot (ej. uno CANCELADO
    // conviviendo con el activo — no compite por la tupla), el span/endMin
    // visible es el máximo entre ambos.
    startSlot.endMin = Math.max(startSlot.endMin ?? endMin, endMin);
    startSlot.spanCells = Math.max(startSlot.spanCells || 1, span);
  }

  // Segunda pasada: marcar `covered` en los slots que caen dentro del span de
  // algún slot de inicio. Post-loop para no depender del orden de inserción de
  // los turnos ni de recalcular al vuelo si spanCells creció por un 2º turno.
  for (const b of outBlocks) {
    for (let i = 0; i < b.slots.length; i++) {
      const s = b.slots[i];
      if (s.turnos.length > 0 && s.spanCells > 1) {
        for (let j = i + 1; j < i + s.spanCells && j < b.slots.length; j++) {
          b.slots[j].covered = true;
        }
      }
    }
  }

  return { blocks: outBlocks, huerfanos };
}
