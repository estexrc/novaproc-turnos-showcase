export const debugLog = (...args) => {
  if (import.meta.env.DEV) console.log(...args);
};

// Utility: merge class names (Shadcn/ui pattern)
export function cn(...classes) {
  return classes.filter(Boolean).join(" ");
}

// Normalize vital sign fields: return null for empty/whitespace, trimmed string otherwise
export const emptyToNull = (val) => {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  return trimmed === '' ? null : trimmed;
};

// True when a vital sign value was actually recorded (tolerates null, undefined, "" and whitespace)
export const isVitalRegistered = (val) =>
  val !== null && val !== undefined && String(val).trim() !== '';

// Format date string DD/MM/YYYY
export function formatDate(dateStr) {
  if (!dateStr) return "";
  const [year, month, day] = dateStr.split("-");
  return `${day}/${month}/${year}`;
}

// Format local date to YYYY-MM-DD
export function formatDateLocal(date) {
  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, "0");
  const d = date.getDate().toString().padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Format a full timestamp to 'DD/MM/YYYY HH:mm' in local time.
 * Pass { withTime: false } to get just 'DD/MM/YYYY'.
 */
export function formatDateTime(timestamp, { withTime = true } = {}) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  const day = date.getDate().toString().padStart(2, "0");
  const month = (date.getMonth() + 1).toString().padStart(2, "0");
  const year = date.getFullYear();
  if (!withTime) return `${day}/${month}/${year}`;
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  return `${day}/${month}/${year} ${hours}:${minutes}`;
}

// Antelación mínima para modificar un turno (reprogramar/cancelar): más de 1
// hora contra el momento actual. Misma regla en portal paciente y staff
// (D3, F-RESCHED-STAFF) — réplica exacta de canModify (ex DashboardPaciente.jsx).
export function canModifyAppointment(appt) {
  const apptDateTime = new Date(`${appt.appointment_date}T${appt.start_time}`);
  const diffMs = apptDateTime - new Date();
  return diffMs > 60 * 60 * 1000;
}

// Convert empty-string UUID fields to null before sending to Postgres.
// Use explicit === "" check (not || null) to avoid converting 0 or false.
export function sanitizeUuidFields(obj, keys) {
  const result = { ...obj };
  for (const key of keys) {
    if (result[key] === "") result[key] = null;
  }
  return result;
}

// Hex to RGBA
export function hexToRGBA(hex, alpha = 1) {
  if (!hex || typeof hex !== "string" || hex[0] !== "#") hex = "#0ea5e9";
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Specialty color map
export const SPECIALTY_COLORS = {
  Kinesiología: "bg-sky-50 text-sky-700 border-sky-200",
  Psicología: "bg-purple-50 text-purple-700 border-purple-200",
  Nutrición: "bg-green-50 text-green-700 border-green-200",
  Traumatología: "bg-orange-50 text-orange-700 border-orange-200",
  Odontología: "bg-blue-50 text-blue-700 border-blue-200",
  Dermatología: "bg-rose-50 text-rose-700 border-rose-200",
  Cardiología: "bg-red-50 text-red-700 border-red-200",
  Pediatría: "bg-amber-50 text-amber-700 border-amber-200",
};

export const SPECIALTY_AVATAR_COLORS = {
  Kinesiología: "from-sky-400 to-sky-600",
  Psicología: "from-purple-400 to-purple-600",
  Nutrición: "from-green-400 to-green-600",
  Traumatología: "from-orange-400 to-orange-600",
  Odontología: "from-blue-400 to-blue-600",
  Dermatología: "from-rose-400 to-rose-600",
  Cardiología: "from-red-400 to-red-600",
  Pediatría: "from-amber-400 to-amber-600",
};

export function getInvitationBadge(status, userId) {
  if (userId) {
    return {
      label: 'Activo',
      className: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
      tooltip: 'El paciente verificó su identidad y tiene acceso al portal.',
    };
  }

  const map = {
    pending: {
      label: 'Sin invitar',
      className: 'bg-slate-50 text-slate-600 border border-slate-200',
      tooltip: 'Todavía no se envió la invitación por email.',
    },
    sent: {
      label: 'Invitación enviada',
      className: 'bg-sky-50 text-sky-700 border border-sky-200',
      tooltip: 'El email salió desde Resend. Esperando confirmación de entrega.',
    },
    delivered: {
      label: 'Invitación entregada',
      className: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
      tooltip: 'Resend confirmó que el email llegó al servidor del destinatario. Falta que el paciente lo abra y verifique su identidad.',
    },
    bounced: {
      label: 'Rebotó',
      className: 'bg-rose-50 text-rose-700 border border-rose-200',
      tooltip: 'El email rebotó. Verificar la dirección y reenviar la invitación desde el botón del card.',
    },
    complained: {
      label: 'Marcado como spam',
      className: 'bg-rose-50 text-rose-700 border border-rose-200',
      tooltip: 'El paciente marcó el email como spam. Contactarlo por otro canal antes de reintentar.',
    },
    failed: {
      label: 'Falló el envío',
      className: 'bg-rose-50 text-rose-700 border border-rose-200',
      tooltip: 'Resend reportó error en el envío. Reintentar la invitación desde el botón del card.',
    },
  };

  return map[status] ?? {
    label: 'Sin estado',
    className: 'bg-slate-50 text-slate-500 border border-slate-200',
    tooltip: `Estado desconocido: ${status}`,
  };
}

// Status de appointment que requieren un label en español distinto del
// capitalizado automático. El resto (CONFIRMADO, ASISTIÓ, FALTÓ, CANCELADO) ya
// está en español y se capitaliza solo.
const APPOINTMENT_STATUS_LABELS = {
  BLOCKED: 'Bloqueado',
};

/**
 * Label de presentación del nombre de un appointment. Criterio ÚNICO de BLOCKED:
 * los bloqueos no tienen paciente, muestran el motivo (o "Bloqueado").
 * @param {object} appt fila con { status, cancellation_reason }
 * @param {string} fallbackName nombre del paciente ya resuelto (varía el campo según la vista)
 */
export function getAppointmentLabel(appt, fallbackName) {
  if (appt?.status === 'BLOCKED') return appt.cancellation_reason || 'Bloqueado';
  return fallbackName || 'Paciente';
}

/**
 * Label de presentación del status de un appointment. BLOCKED → "Bloqueado";
 * el resto se capitaliza (CONFIRMADO → "Confirmado").
 */
export function getStatusLabel(status) {
  if (!status) return '';
  return APPOINTMENT_STATUS_LABELS[status] || (status.charAt(0) + status.slice(1).toLowerCase());
}
