import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { buildAppointmentIcs, type AppointmentIcsParams } from "./ics.ts";

function baseParams(overrides: Partial<AppointmentIcsParams> = {}): AppointmentIcsParams {
  return {
    appointmentId: "appt-123",
    startDateAR: "2026-07-01",
    startTime: "15:45",
    durationMinutes: 30,
    summary: "Turno - Clínica San Martín (Cardiología)",
    location: "Jujuy 1540, Rosario",
    organizerName: "Clínica San Martín",
    organizerEmail: "turnos@novaproc.com",
    attendeeEmail: "paciente@example.com",
    ...overrides,
  };
}

// Extrae el valor de una propiedad (primera línea que matchea PROP:).
function getProp(ics: string, prop: string): string | undefined {
  const line = ics.split("\r\n").find((l) => l.startsWith(`${prop}:`));
  return line?.slice(prop.length + 1);
}

// 1. Caso normal: 2026-07-01 15:45 AR, 30min → AR+3h.
Deno.test("1. caso normal: DTSTART/DTEND en UTC (AR+3h)", () => {
  const ics = buildAppointmentIcs(baseParams());
  assertStringIncludes(ics, "DTSTART:20260701T184500Z");
  assertStringIncludes(ics, "DTEND:20260701T191500Z");
  // estructura mínima del VCALENDAR
  assertStringIncludes(ics, "VERSION:2.0");
  assertStringIncludes(ics, "PRODID:-//NovaProc//Turnos//ES");
  assertStringIncludes(ics, "METHOD:REQUEST");
  assertStringIncludes(ics, "CALSCALE:GREGORIAN");
  assertStringIncludes(ics, "STATUS:CONFIRMED");
  assertStringIncludes(ics, "SEQUENCE:0");
  assertStringIncludes(ics, "ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=FALSE:mailto:paciente@example.com");
  assertStringIncludes(ics, "ORGANIZER;CN=Clínica San Martín:mailto:turnos@novaproc.com");
  // DTSTAMP es "ahora" en UTC → validamos el formato, no el valor.
  assertMatch(ics, /DTSTAMP:\d{8}T\d{6}Z/);
});

// 2. Cruce de medianoche por conversión UTC: 22:30 AR → día siguiente en UTC.
Deno.test("2. cruce de medianoche por conversión AR→UTC", () => {
  const ics = buildAppointmentIcs(baseParams({ startTime: "22:30", durationMinutes: 30 }));
  // 22:30 AR + 3h = 01:30 UTC del 2026-07-02
  assertStringIncludes(ics, "DTSTART:20260702T013000Z");
  assertStringIncludes(ics, "DTEND:20260702T020000Z");
});

// 3. Cruce de medianoche por duración (en UTC).
Deno.test("3. cruce de medianoche por duración", () => {
  // 20:30 AR = 23:30 UTC; +60min → 00:30 UTC del día siguiente.
  const ics = buildAppointmentIcs(baseParams({ startTime: "20:30", durationMinutes: 60 }));
  assertStringIncludes(ics, "DTSTART:20260701T233000Z");
  assertStringIncludes(ics, "DTEND:20260702T003000Z");
});

// 4. Escaping: la coma de LOCATION aparece escapada (\,).
Deno.test("4. escaping de texto libre (coma en LOCATION)", () => {
  const ics = buildAppointmentIcs(baseParams({ location: "Jujuy 1540, Rosario" }));
  assertStringIncludes(ics, "LOCATION:Jujuy 1540\\, Rosario");
  // y el SUMMARY con paréntesis se mantiene legible (paréntesis no se escapan).
  assertStringIncludes(ics, "SUMMARY:Turno - Clínica San Martín (Cardiología)");
});

// 4b. Escaping extra: backslash y punto y coma.
Deno.test("4b. escaping de backslash y punto y coma", () => {
  const ics = buildAppointmentIcs(baseParams({ location: "Av. X; piso 2 \\ ala B" }));
  assertStringIncludes(ics, "LOCATION:Av. X\\; piso 2 \\\\ ala B");
});

// 5. location vacío → no se emite línea LOCATION.
Deno.test("5. location vacío omite la línea LOCATION", () => {
  const ics = buildAppointmentIcs(baseParams({ location: "" }));
  assert(!ics.includes("LOCATION:"), "no debe haber línea LOCATION cuando location===''");
  // el resto sigue presente
  assertStringIncludes(ics, "SUMMARY:");
  assertStringIncludes(ics, "DTSTART:");
});

// 6. UID estable: mismo appointmentId → mismo UID en dos llamadas.
Deno.test("6. UID estable e idempotente para el mismo appointmentId", () => {
  const a = buildAppointmentIcs(baseParams());
  const b = buildAppointmentIcs(baseParams({ startTime: "16:00" })); // otros campos cambian
  assertEquals(getProp(a, "UID"), "appt-123@turnos.novaproc.com");
  assertEquals(getProp(a, "UID"), getProp(b, "UID"));
});

// 7. CRLF entre propiedades y al final.
Deno.test("7. CRLF entre propiedades y terminación CRLF", () => {
  const ics = buildAppointmentIcs(baseParams());
  assertStringIncludes(ics, "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n");
  assert(ics.endsWith("END:VCALENDAR\r\n"), "el archivo debe terminar en CRLF");
  // no debe haber LF "pelado" (sin CR) en ninguna parte
  assert(!/[^\r]\n/.test(ics), "todo \\n debe ir precedido de \\r (CRLF)");
});

// 8. Folding: una línea > 75 octetos se pliega con continuación que arranca con espacio.
Deno.test("8. line folding a 75 octetos (continuación con espacio)", () => {
  const longSummary = "Turno - " + "Clínica de Especialidades Médicas del Litoral ".repeat(3);
  const ics = buildAppointmentIcs(baseParams({ summary: longSummary }));
  const physicalLines = ics.split("\r\n");
  for (const line of physicalLines) {
    assert(
      new TextEncoder().encode(line).length <= 75,
      `línea excede 75 octetos: ${line}`,
    );
  }
  // debe existir al menos una línea de continuación (empieza con espacio)
  assert(physicalLines.some((l) => l.startsWith(" ")), "debe haber continuación plegada");
});
