// TZ-PIN (IMPRESCINDIBLE): los tests de buildWeekDates/formatDateLocal sólo
// reproducen el off-by-one de día con zona AR (UTC-3). Sin esto, un toISOString
// reintroducido pasaría verde-falso. Node aplica process.env.TZ en runtime
// (verificado: getTimezoneOffset()===180). El guard de abajo lo blinda.
process.env.TZ = 'America/Argentina/Buenos_Aires';

import { describe, it, expect } from 'vitest';
import {
  buildDayBlocks,
  buildWeekDates,
  buildWeekHoursUnion,
  matchTurnosToBlocks,
  countCoveredRows,
} from '../calendar-grid.js';
import { formatDateLocal } from '../utils.js';

// Helper: filas de schedules con valores por defecto sensatos.
const sched = (overrides = {}) => ({
  day_of_week: 1,
  is_active: true,
  start_time: '09:00',
  end_time: '13:00',
  slot_duration: 30,
  ...overrides,
});

describe('buildDayBlocks', () => {
  it('smoke: es callable', () => {
    expect(typeof buildDayBlocks).toBe('function');
  });

  it('a) 1 bloque 09:00-13:00 slot 30 → 8 slots', () => {
    const blocks = buildDayBlocks([sched()], 1, '2026-06-22');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].slots).toHaveLength(8);
    expect(blocks[0].slots[0].time).toBe('09:00');
    expect(blocks[0].slots[7].time).toBe('12:30');
    expect(blocks[0].start).toBe('09:00');
    expect(blocks[0].end).toBe('13:00');
    expect(blocks[0].slot_duration).toBe(30);
  });

  it('b) 2 bloques (09-13 a 30, 14-19 a 15) → 8 y 20 slots, ordenados por start', () => {
    const schedules = [
      sched({ start_time: '14:00', end_time: '19:00', slot_duration: 15 }),
      sched({ start_time: '09:00', end_time: '13:00', slot_duration: 30 }),
    ];
    const blocks = buildDayBlocks(schedules, 1, '2026-06-22');
    expect(blocks).toHaveLength(2);
    expect(blocks[0].start).toBe('09:00');
    expect(blocks[0].slots).toHaveLength(8);
    expect(blocks[1].start).toBe('14:00');
    expect(blocks[1].slots).toHaveLength(20);
  });

  it('c) día sin schedules → []', () => {
    expect(buildDayBlocks([], 1, '2026-06-22')).toEqual([]);
  });

  it('descarta filas de otro día o inactivas', () => {
    const schedules = [
      sched({ day_of_week: 2 }),
      sched({ is_active: false }),
      sched({ day_of_week: 1, is_active: true }),
    ];
    const blocks = buildDayBlocks(schedules, 1, '2026-06-22');
    expect(blocks).toHaveLength(1);
  });

  it('isPast: slots anteriores a nowAR son true; posteriores false', () => {
    // nowAR fijo: 2026-06-22 12:00 hora Argentina (UTC-3).
    const nowAR = new Date('2026-06-22T12:00:00-03:00');
    const blocks = buildDayBlocks(
      [sched({ start_time: '09:00', end_time: '15:00', slot_duration: 60 })],
      1,
      '2026-06-22',
      nowAR
    );
    const byTime = Object.fromEntries(blocks[0].slots.map(s => [s.time, s.isPast]));
    expect(byTime['09:00']).toBe(true);   // pasado
    expect(byTime['11:00']).toBe(true);   // pasado
    expect(byTime['13:00']).toBe(false);  // futuro
    expect(byTime['14:00']).toBe(false);  // futuro
  });
});

describe('buildWeekDates (off-by-one de día / TZ AR, candado F-CAL-WEEKDAYS)', () => {
  it('GUARD: la zona del runner es America/Argentina/Buenos_Aires (UTC-3)', () => {
    // Si esto falla, la TZ no quedó fijada y los casos de abajo serían verde-falso.
    expect(new Date(2026, 5, 26, 22, 0, 0).getTimezoneOffset()).toBe(180);
  });

  it('caso bug nocturno: vie 26-jun 22:00 ART → Lun-Vie reales (sin sábado, con lunes)', () => {
    // 22:00 ART = 01:00 UTC del día siguiente: con toISOString cada fecha saltaba +1.
    const currentDate = new Date(2026, 5, 26, 22, 0, 0);
    expect(buildWeekDates(currentDate)).toEqual([
      '2026-06-22', // Lun
      '2026-06-23', // Mar
      '2026-06-24', // Mié
      '2026-06-25', // Jue
      '2026-06-26', // Vie
    ]);
  });

  it('caso diurno de control: misma fecha 10:00 → idéntico resultado (consistencia)', () => {
    const currentDate = new Date(2026, 5, 26, 10, 0, 0);
    expect(buildWeekDates(currentDate)).toEqual([
      '2026-06-22',
      '2026-06-23',
      '2026-06-24',
      '2026-06-25',
      '2026-06-26',
    ]);
  });

  it('domingo de referencia ancla en el lunes anterior (cdow: Dom→6)', () => {
    // Dom 28-jun 22:00 ART: la semana Lun-Vie es la del 22 al 26.
    const currentDate = new Date(2026, 5, 28, 22, 0, 0);
    expect(buildWeekDates(currentDate)).toEqual([
      '2026-06-22',
      '2026-06-23',
      '2026-06-24',
      '2026-06-25',
      '2026-06-26',
    ]);
  });
});

describe('formatDateLocal (TZ AR)', () => {
  it('22:00 ART devuelve la fecha LOCAL, no la UTC (+1)', () => {
    const d = new Date(2026, 5, 26, 22, 0, 0);
    // toISOString daría 2026-06-27 (UTC); formatDateLocal mantiene el día local.
    expect(formatDateLocal(d)).toBe('2026-06-26');
    expect(d.toISOString().split('T')[0]).toBe('2026-06-27'); // documenta el porqué del fix
  });
});

describe('buildWeekHoursUnion', () => {
  it('d) une y ordena horas únicas de los días', () => {
    const dia1 = [{ slots: [{ time: '09:00' }, { time: '09:30' }] }];
    const dia2 = [{ slots: [{ time: '09:00' }, { time: '09:15' }] }];
    expect(buildWeekHoursUnion([dia1, dia2])).toEqual(['09:00', '09:15', '09:30']);
  });

  it('todos los días vacíos → []', () => {
    expect(buildWeekHoursUnion([[], [], [], [], [], [], []])).toEqual([]);
  });
});

describe('matchTurnosToBlocks (contención, candado Bug #29)', () => {
  const dia = (dateStr) =>
    buildDayBlocks(
      [
        sched({ start_time: '09:00', end_time: '13:00', slot_duration: 30 }),
        sched({ start_time: '14:00', end_time: '18:00', slot_duration: 30 }),
      ],
      1,
      dateStr
    );

  it('e) CONTENCIÓN: turno 10:15 con slots de 30 → cae en slot 10:00, sin huérfanos', () => {
    const blocks = dia('2026-06-22');
    const turnos = [{ fecha: '2026-06-22', hora: '10:15', id: 't1' }];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    expect(res.huerfanos).toEqual([]);
    const slot10 = res.blocks[0].slots.find(s => s.time === '10:00');
    expect(slot10.turnos.map(t => t.id)).toEqual(['t1']);
    // No aparece duplicado en otros slots
    const total = res.blocks.flatMap(b => b.slots).reduce((n, s) => n + s.turnos.length, 0);
    expect(total).toBe(1);
  });

  it('f) HUÉRFANO fuera de horario: turno 21:15 → huerfanos, en ningún slot', () => {
    const blocks = dia('2026-06-22');
    const turnos = [{ fecha: '2026-06-22', hora: '21:15', id: 't2' }];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    expect(res.huerfanos.map(t => t.id)).toEqual(['t2']);
    const total = res.blocks.flatMap(b => b.slots).reduce((n, s) => n + s.turnos.length, 0);
    expect(total).toBe(0);
  });

  it('g) HUÉRFANO en gap entre bloques: turno 13:30 → huérfano', () => {
    const blocks = dia('2026-06-22');
    const turnos = [{ fecha: '2026-06-22', hora: '13:30', id: 't3' }];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    expect(res.huerfanos.map(t => t.id)).toEqual(['t3']);
  });

  it('filtra turnos de otra fecha', () => {
    const blocks = dia('2026-06-22');
    const turnos = [
      { fecha: '2026-06-23', hora: '10:00', id: 'otro' },
      { fecha: '2026-06-22', hora: '09:00', id: 'hoy' },
    ];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const matched = res.blocks.flatMap(b => b.slots).flatMap(s => s.turnos);
    expect(matched.map(t => t.id)).toEqual(['hoy']);
    expect(res.huerfanos).toEqual([]);
  });

  it('tolera hora "HH:MM:SS" y ordena turnos por hora dentro del slot/huérfanos', () => {
    const blocks = dia('2026-06-22');
    const turnos = [
      { fecha: '2026-06-22', hora: '09:20:00', id: 'b' },
      { fecha: '2026-06-22', hora: '09:05:00', id: 'a' },
      { fecha: '2026-06-22', hora: '23:30:00', id: 'huerfano2' },
      { fecha: '2026-06-22', hora: '21:00:00', id: 'huerfano1' },
    ];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const slot9 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot9.turnos.map(t => t.id)).toEqual(['a', 'b']); // 09:05 antes que 09:20
    expect(res.huerfanos.map(t => t.id)).toEqual(['huerfano1', 'huerfano2']); // 21:00 antes que 23:30
  });

  it('ningún turno del día se descarta: o cae en slot o en huérfanos', () => {
    const blocks = dia('2026-06-22');
    const turnos = [
      { fecha: '2026-06-22', hora: '09:00', id: '1' },
      { fecha: '2026-06-22', hora: '13:30', id: '2' },
      { fecha: '2026-06-22', hora: '15:45', id: '3' },
      { fecha: '2026-06-22', hora: '06:00', id: '4' },
    ];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const inSlots = res.blocks.flatMap(b => b.slots).flatMap(s => s.turnos.map(t => t.id));
    const all = [...inSlots, ...res.huerfanos.map(t => t.id)].sort();
    expect(all).toEqual(['1', '2', '3', '4']);
  });

  it('sin duration_minutes (regresión F-CAL-SLOTS): spanCells=1, sin celdas cubiertas', () => {
    const blocks = dia('2026-06-22');
    const turnos = [{ fecha: '2026-06-22', hora: '09:00', id: 't1' }];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const slot9 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot9.spanCells).toBe(1);
    const slot930 = res.blocks[0].slots.find(s => s.time === '09:30');
    expect(slot930.covered).toBe(false);
  });
});

describe('matchTurnosToBlocks — spanning por duración (F-TURNO-DUR/FTD.4)', () => {
  it('a) 60min en grilla de 30min → spanCells=2, la 2da celda queda covered sin turnos propios', () => {
    const blocks = buildDayBlocks(
      [sched({ start_time: '09:00', end_time: '13:00', slot_duration: 30 })],
      1,
      '2026-06-22'
    );
    const turnos = [{ fecha: '2026-06-22', hora: '09:00', duration_minutes: 60, id: 't1' }];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const slot900 = res.blocks[0].slots.find(s => s.time === '09:00');
    const slot930 = res.blocks[0].slots.find(s => s.time === '09:30');
    const slot1000 = res.blocks[0].slots.find(s => s.time === '10:00');
    expect(slot900.turnos.map(t => t.id)).toEqual(['t1']);
    expect(slot900.spanCells).toBe(2);
    expect(slot930.covered).toBe(true);
    expect(slot930.turnos).toEqual([]);
    expect(slot1000.covered).toBe(false); // el span no se pasa de las 2 celdas
  });

  it('c) grilla heterogénea intra-día: turno de 60min en bloque de 20min → span 3, no contamina el bloque de 30min', () => {
    const blocks = buildDayBlocks(
      [
        sched({ start_time: '09:00', end_time: '11:00', slot_duration: 30 }),
        sched({ start_time: '14:00', end_time: '16:00', slot_duration: 20 }),
      ],
      1,
      '2026-06-22'
    );
    const turnos = [{ fecha: '2026-06-22', hora: '14:00', duration_minutes: 60, id: 't2' }];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const bloque30 = res.blocks.find(b => b.start === '09:00');
    const bloque20 = res.blocks.find(b => b.start === '14:00');
    // Bloque 20': span de 3 celdas de 20' (14:00, 14:20, 14:40) = 60min.
    const start = bloque20.slots.find(s => s.time === '14:00');
    expect(start.spanCells).toBe(3);
    expect(bloque20.slots.filter(s => s.covered).map(s => s.time)).toEqual(['14:20', '14:40']);
    // El bloque de 30' no se ve afectado en absoluto.
    expect(bloque30.slots.every(s => !s.covered && s.turnos.length === 0)).toBe(true);
  });

  it('d) huérfano parcial (D7): recorte retroactivo del bloque acota el span sin generar celdas fantasma', () => {
    // Turno 60' creado cuando el bloque llegaba a las 10:00 (2 celdas de 30').
    // Se "recorta" el schedule (simulado acá pasando directamente un bloque ya
    // recortado a 09:00-09:30, como si buildDayBlocks se llamara post-recorte).
    const blocksTrimmed = buildDayBlocks(
      [sched({ start_time: '09:00', end_time: '09:30', slot_duration: 30 })],
      1,
      '2026-06-22'
    );
    const turnos = [{ fecha: '2026-06-22', hora: '09:00', duration_minutes: 60, id: 't3' }];
    const res = matchTurnosToBlocks(blocksTrimmed, turnos, '2026-06-22');
    expect(res.huerfanos).toEqual([]); // el inicio sigue siendo válido, no es huérfano total
    const slot900 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot900.spanCells).toBe(1); // acotado a la única celda que sobrevivió
    expect(slot900.endMin).toBe(9 * 60 + 30); // nunca 10:00 — sin celda fantasma
    expect(res.blocks[0].slots).toHaveLength(1); // no hay una 2da celda a marcar covered
  });

  it('BLOCKED (rango D16, fila larga) usa el mismo spanning que un turno', () => {
    const blocks = buildDayBlocks(
      [sched({ start_time: '09:00', end_time: '13:00', slot_duration: 30 })],
      1,
      '2026-06-22'
    );
    const turnos = [{ fecha: '2026-06-22', hora: '09:00', duration_minutes: 90, status: 'BLOCKED', id: 'b1' }];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const slot900 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot900.spanCells).toBe(3); // 09:00, 09:30, 10:00
    expect(res.blocks[0].slots.filter(s => s.covered).map(s => s.time)).toEqual(['09:30', '10:00']);
  });

  it('2 turnos en el mismo slot de inicio (activo + cancelado con distinta duración): span = máximo', () => {
    const blocks = buildDayBlocks(
      [sched({ start_time: '09:00', end_time: '13:00', slot_duration: 30 })],
      1,
      '2026-06-22'
    );
    const turnos = [
      { fecha: '2026-06-22', hora: '09:00', duration_minutes: 30, status: 'CANCELADO', id: 'c1' },
      { fecha: '2026-06-22', hora: '09:00', duration_minutes: 60, status: 'CONFIRMADO', id: 'a1' },
    ];
    const res = matchTurnosToBlocks(blocks, turnos, '2026-06-22');
    const slot900 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot900.turnos.map(t => t.id).sort()).toEqual(['a1', 'c1']);
    expect(slot900.spanCells).toBe(2);
  });
});

describe('matchTurnosToBlocks — es_sobreturno siempre a "Fuera de horario" (D19)', () => {
  const blocks = () => buildDayBlocks(
    [sched({ start_time: '09:00', end_time: '13:00', slot_duration: 30 })],
    1,
    '2026-06-22'
  );

  it('sobreturno con start_time coincidente con un slot de la grilla → huérfano, no ocupa el slot', () => {
    const turnos = [{ fecha: '2026-06-22', hora: '09:00', es_sobreturno: true, id: 'sobre1' }];
    const res = matchTurnosToBlocks(blocks(), turnos, '2026-06-22');
    expect(res.huerfanos.map(t => t.id)).toEqual(['sobre1']);
    const slot900 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot900.turnos).toEqual([]);
  });

  it('sobreturno no compite por span con un turno normal en el mismo slot de inicio', () => {
    const turnos = [
      { fecha: '2026-06-22', hora: '09:00', duration_minutes: 60, status: 'CONFIRMADO', id: 'normal1' },
      { fecha: '2026-06-22', hora: '09:00', es_sobreturno: true, id: 'sobre2' },
    ];
    const res = matchTurnosToBlocks(blocks(), turnos, '2026-06-22');
    expect(res.huerfanos.map(t => t.id)).toEqual(['sobre2']);
    const slot900 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot900.turnos.map(t => t.id)).toEqual(['normal1']);
    expect(slot900.spanCells).toBe(2); // span del normal intacto, sin inflar por el sobreturno
  });

  it('sobreturno off-grid sigue en huérfanos (sin regresión)', () => {
    const turnos = [{ fecha: '2026-06-22', hora: '21:15', es_sobreturno: true, id: 'sobre3' }];
    const res = matchTurnosToBlocks(blocks(), turnos, '2026-06-22');
    expect(res.huerfanos.map(t => t.id)).toEqual(['sobre3']);
  });

  it('turno normal (es_sobreturno false/ausente) en start_time de grilla sigue matcheando al slot (sin regresión)', () => {
    const turnos = [{ fecha: '2026-06-22', hora: '09:00', id: 'normal2' }];
    const res = matchTurnosToBlocks(blocks(), turnos, '2026-06-22');
    expect(res.huerfanos).toEqual([]);
    const slot900 = res.blocks[0].slots.find(s => s.time === '09:00');
    expect(slot900.turnos.map(t => t.id)).toEqual(['normal2']);
  });
});

describe('countCoveredRows', () => {
  it('cuenta filas dentro de [startTime, endMin) sobre un eje simple', () => {
    const rows = ['09:00', '09:30', '10:00', '10:30'];
    expect(countCoveredRows(rows, '09:00', 10 * 60)).toBe(2); // 09:00, 09:30
    expect(countCoveredRows(rows, '09:00', 10 * 60 + 30)).toBe(3);
    expect(countCoveredRows(rows, '09:00', 9 * 60 + 1)).toBe(1); // no llega a 09:30
  });

  it('eje heterogéneo (unión semanal con filas de otro día intercaladas): cuenta por instante, no por índice', () => {
    // Este día tiene slots de 30' (09:00, 09:30) pero la unión semanal
    // intercala 09:15 (de otro día con slots de 15'). Un turno de 60' desde
    // 09:00 debe cubrir las 4 filas de la unión hasta 10:00, no solo "2".
    const weekRows = ['09:00', '09:15', '09:30', '09:45', '10:00', '10:15'];
    expect(countCoveredRows(weekRows, '09:00', 10 * 60)).toBe(4);
  });

  it('startTime ausente en rowTimes → 1 (defensivo)', () => {
    expect(countCoveredRows(['09:00', '09:30'], '11:00', 12 * 60)).toBe(1);
  });
});
