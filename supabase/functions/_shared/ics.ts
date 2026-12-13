// ─────────────────────────────────────────────────────────────────────────────
// Generador de .ics (invitación de calendario) — F09.4
//
// Produce el contenido de un archivo iCalendar (RFC 5545) para un turno, que el
// dispatcher (F09.5) adjuntará al mail de CONFIRMACIÓN. Función PURA: no lee DB
// ni red; el dispatcher arma los datos por JOIN y los pasa como argumentos.
//
// Decisiones de formato (ver §4.6 del feature doc F09):
//   - METHOD:REQUEST → es una invitación; un reenvío con el mismo UID REEMPLAZA
//     el evento en el calendario del paciente (no duplica).
//   - Horas en UTC con sufijo Z. Argentina es UTC-3 TODO el año (sin DST), así
//     que UTC = hora local AR + 3h. NO emitimos hora local sin TZID ni VTIMEZONE.
//   - Texto libre (SUMMARY/LOCATION/DESCRIPTION) escapado según RFC 5545 §3.3.11.
//   - Líneas separadas por CRLF y plegadas a 75 octetos (RFC 5545 §3.1).
//
// Responsabilidad ÚNICA: construir el string .ics. El adjunto y el envío son F09.5.
// ─────────────────────────────────────────────────────────────────────────────

// Argentina (America/Argentina/Buenos_Aires) es UTC-3 fijo, sin horario de
// verano. Para convertir una hora local AR a UTC se le SUMAN 3 horas.
const AR_UTC_OFFSET_HOURS = 3;

const ICS_PRODID = "-//NovaProc//Turnos//ES";
const ICS_UID_DOMAIN = "turnos.novaproc.com";

export interface AppointmentIcsParams {
  appointmentId: string;
  startDateAR: string; // 'YYYY-MM-DD' (fecha local AR)
  startTime: string; // 'HH:MM' o 'HH:MM:SS' (24h, hora local AR)
  durationMinutes: number;
  summary: string; // ej. "Turno - <clinicName> (<specialty>)"
  location: string; // dirección de la clínica (puede venir '')
  organizerName: string;
  organizerEmail: string;
  attendeeEmail: string;
}

// ── Escaping de texto libre (RFC 5545 §3.3.11) ───────────────────────────────
// Orden importa: el backslash se escapa PRIMERO para no doble-escapar los demás.
// Saltos de línea (CR, LF, CRLF) → la secuencia literal "\n".
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

// ── Valor de parámetro (ej. CN del ORGANIZER) ────────────────────────────────
// RFC 5545 §3.2: si el valor contiene ',', ';' o ':' debe ir entre comillas
// dobles. La comilla doble no puede aparecer dentro de un valor de parámetro,
// así que se elimina.
function quoteParamValue(value: string): string {
  const cleaned = value.replace(/"/g, "");
  return /[,;:]/.test(cleaned) ? `"${cleaned}"` : cleaned;
}

// ── Plegado de líneas a 75 octetos (RFC 5545 §3.1) ───────────────────────────
// Cuenta octetos UTF-8 y nunca parte un codepoint: corta antes de un carácter
// que excedería el límite. Las líneas de continuación empiezan con un espacio
// (por eso su contenido se limita a 74 octetos: 1 espacio + 74 = 75).
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;

  const out: string[] = [];
  let current = "";
  let currentBytes = 0;
  let isFirst = true;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    const limit = isFirst ? 75 : 74;
    if (currentBytes + chBytes > limit) {
      out.push(current);
      current = ch;
      currentBytes = chBytes;
      isFirst = false;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  out.push(current);
  return out.join("\r\n ");
}

// ── Hora local AR → instante UTC, formateado YYYYMMDDTHHMMSSZ ─────────────────
// Tratamos los componentes de pared AR como si fueran UTC (Date.UTC) y le
// sumamos el offset de 3h: el resultado es el instante UTC correcto. Date hace
// los cruces de medianoche/mes/año por nosotros.
function arToUtcStamp(dateAR: string, timeAR: string): string {
  const [year, month, day] = dateAR.split("-").map(Number);
  const timeParts = timeAR.split(":").map(Number);
  const hours = timeParts[0] ?? 0;
  const minutes = timeParts[1] ?? 0;
  const seconds = timeParts[2] ?? 0;

  const epochMs =
    Date.UTC(year, month - 1, day, hours, minutes, seconds) +
    AR_UTC_OFFSET_HOURS * 60 * 60 * 1000;
  return formatUtcStamp(epochMs);
}

// epoch (ms) → 'YYYYMMDDTHHMMSSZ' usando los getters UTC (independiente del TZ
// del host donde corra Deno).
function formatUtcStamp(epochMs: number): string {
  const d = new Date(epochMs);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}` +
    `T${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`
  );
}

// ── Generador principal ──────────────────────────────────────────────────────
export function buildAppointmentIcs(params: AppointmentIcsParams): string {
  const {
    appointmentId,
    startDateAR,
    startTime,
    durationMinutes,
    summary,
    location,
    organizerName,
    organizerEmail,
    attendeeEmail,
  } = params;

  const dtStart = arToUtcStamp(startDateAR, startTime);

  // DTEND = DTSTART + duración. Recomputamos el epoch de inicio para sumarle la
  // duración (Date resuelve cruces de medianoche).
  const [year, month, day] = startDateAR.split("-").map(Number);
  const timeParts = startTime.split(":").map(Number);
  const startEpochMs =
    Date.UTC(year, month - 1, day, timeParts[0] ?? 0, timeParts[1] ?? 0, timeParts[2] ?? 0) +
    AR_UTC_OFFSET_HOURS * 60 * 60 * 1000;
  const dtEnd = formatUtcStamp(startEpochMs + durationMinutes * 60 * 1000);

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${ICS_PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:${appointmentId}@${ICS_UID_DOMAIN}`,
    // SEQUENCE:0 — MVP. Como el UID es estable, un reenvío reemplaza el evento.
    // Para updates incrementales el dispatcher PODRÍA incrementar SEQUENCE, pero
    // no la cableamos a estado: queda fija en 0.
    "SEQUENCE:0",
    `DTSTAMP:${formatUtcStamp(Date.now())}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
  ];

  // LOCATION: se omite la línea entera si no hay dirección.
  if (location !== "") {
    lines.push(`LOCATION:${escapeIcsText(location)}`);
  }

  lines.push(
    `DESCRIPTION:${escapeIcsText(summary)}`,
    `ORGANIZER;CN=${quoteParamValue(organizerName)}:mailto:${organizerEmail}`,
    `ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=FALSE:mailto:${attendeeEmail}`,
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  );

  // CRLF entre propiedades + CRLF final (RFC 5545). Plegado a 75 octetos.
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
