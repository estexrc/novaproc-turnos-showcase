// ─────────────────────────────────────────────────────────────────────────────
// dispatch-notifications — Despachador del patrón outbox (F09.5a)
//
// Vacía la cola `appointment_notifications`: toma filas `pending`, arma el
// payload por JOIN (appointments / profiles / doctors / clinics), manda el mail
// por Resend (con el .ics adjunto SOLO en confirmaciones) y marca cada fila
// `sent` o `failed`.
//
// ALCANCE F09.5a: esta función se invoca MANUALMENTE (para el smoke). El empujón
// pg_net desde el trigger (F09.5c) y el cron de respaldo + barrido 24h (F09.5e)
// se cablean en sus propias tarjetas. resend-webhook (F09.5d) consumirá los tags
// `flow` / `notification_id` que emitimos acá.
//
// AUTH: verify_jwt=false (config.toml) + secreto propio en header
//   `x-dispatch-secret`, comparado en tiempo constante contra DISPATCH_SECRET
//   (Edge Function Secret — lo carga Esti en el deploy). Mismo posture que
//   resend-webhook / alerts-webhook: sin secreto válido → 401, no procesa.
//
// PHI (Ley 26.529 / 25.326): NUNCA se loguea el html ni el .ics ni datos del
//   paciente. El log de telemetría sigue el posture de resend.ts: solo ids,
//   status, flow, type. (El log de debug estructural va enmascarado y gateado.)
// ─────────────────────────────────────────────────────────────────────────────

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders, handleCorsPreflightRequest } from "../_shared/cors.ts";
import { sendEmail } from "../_shared/resend.ts";
import { renderTemplate } from "../_shared/templates.ts";
import { buildAppointmentIcs } from "../_shared/ics.ts";
import { maskEmail } from "../_shared/utils.ts";
import { initSentry, wrapHandler, captureBusinessEvent } from "../_shared/sentry.ts";
import { emailHtmlConfirmation } from "./email-template-confirmation.ts";
import { emailHtmlCancellation } from "./email-template-cancellation.ts";
import { emailHtmlReminder } from "./email-template-reminder.ts";

initSentry("dispatch-notifications");

// Tamaño máximo de lote por corrida (acota el tiempo del isolate).
const BATCH_LIMIT = 50;

// Día de la semana (0=Domingo) → nombre en español. Para el appointmentDate legible.
const WEEKDAYS_ES = [
  "Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado",
];

// Config por tipo de notificación: template, flow (tag), subject y si lleva .ics.
// Los subjects replican los documentados en los .jsx de F09.3 (con clinicName
// interpolado). Los flows los consumirá resend-webhook (F09.5c).
const TYPE_CONFIG: Record<
  string,
  { html: string; flow: string; subject: (clinicName: string) => string; withIcs: boolean }
> = {
  CONFIRMATION: {
    html: emailHtmlConfirmation,
    flow: "appointment-confirmation",
    subject: (c) => `Confirmación de su turno en ${c}`,
    withIcs: true,
  },
  CANCELLATION: {
    html: emailHtmlCancellation,
    flow: "appointment-cancellation",
    subject: (c) => `Su turno en ${c} fue cancelado`,
    withIcs: false,
  },
  REMINDER_24H: {
    html: emailHtmlReminder,
    flow: "appointment-reminder",
    subject: (c) => `Recordatorio: su turno es mañana en ${c}`,
    withIcs: false,
  },
};

// ── Comparación de secreto en tiempo constante (evita timing attacks) ─────────
// Inline (no toco _shared). Devolver false ante distinta longitud filtra solo la
// longitud del secreto, lo cual es aceptable.
function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

// ── String → base64 (UTF-8 safe) para el content del attachment de Resend ─────
function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

// ── appointment_date 'YYYY-MM-DD' → "Miércoles 01/07/2026" ────────────────────
// getUTCDay sobre Date.UTC evita corrimientos por el TZ del host.
function formatDateAR(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  return `${WEEKDAYS_ES[dow]} ${dd}/${mm}/${y}`;
}

// start_time 'HH:MM[:SS]' → 'HH:MM'.
function timeHHMM(t: string): string {
  return (t ?? "").slice(0, 5);
}

// "Nombre — Dirección" (o solo "Nombre" si no tiene dirección) — mismo formato
// que resolveLocationDisplay en el frontend (Reservar.jsx / DashboardPaciente.jsx
// / Calendario.jsx, D14). No inventa un formato nuevo para el email/.ics.
function formatPlace(name: string, address: string | null | undefined): string {
  return address ? `${name} — ${address}` : name;
}

// minutos desde 'HH:MM[:SS]'.
function toMinutes(t: string): number {
  const [hh, mm] = (t ?? "").slice(0, 5).split(":").map(Number);
  return hh * 60 + mm;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  cors: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

serve(wrapHandler("dispatch-notifications", async (req) => {
  const cors = getCorsHeaders(req);

  const corsResponse = handleCorsPreflightRequest(req);
  if (corsResponse) return corsResponse;

  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, cors);
  }

  // ── AUTH: secreto propio en header, comparado en tiempo constante ───────────
  const provided = req.headers.get("x-dispatch-secret") ?? "";
  const secret = Deno.env.get("DISPATCH_SECRET") ?? "";
  if (!provided || !secret || !timingSafeEqualStr(provided, secret)) {
    captureBusinessEvent("dispatch-notifications auth failed", "error", {});
    return jsonResponse({ ok: false, error: "unauthorized" }, 401, cors);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "";
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500, cors);
  }
  // Log de debug ESTRUCTURAL (sin PHI, email enmascarado), gateado por env.
  const debug = Deno.env.get("DISPATCH_DEBUG") === "1";

  // service role → RLS no le aplica: puede leer/escribir la cola y hacer los JOIN.
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── CLAIM ATÓMICO: reserva un lote de filas pending → sending (F09.5b) ───────
  // No alcanza un SELECT de `pending`: a partir de F09.5c/e habrá dos
  // invocadores concurrentes (empujón pg_net + cron de respaldo) y ambos leerían
  // la MISMA fila → mail enviado DOS VECES. `claim_pending_notifications` hace la
  // reserva atómica (UPDATE ... FOR UPDATE SKIP LOCKED) en una sola sentencia y
  // devuelve SOLO las filas que ESTE invocador tomó, ya en estado 'sending'. Un
  // segundo invocador concurrente no las ve (las salteó SKIP LOCKED). El lote
  // sigue acotado a BATCH_LIMIT (FIFO por created_at, dentro de la RPC).
  const { data: claimed, error: selErr } = await admin
    .rpc("claim_pending_notifications", { p_batch_size: BATCH_LIMIT });

  if (selErr) {
    captureBusinessEvent("dispatch-notifications claim failed", "error", {});
    return jsonResponse({ ok: false, error: "db_error" }, 500, cors);
  }

  // Filas ya RESERVADAS (status='sending'). Tras el envío pasan a 'sent'/'failed'
  // (el UPDATE final filtra por id, así que transiciona bien desde 'sending').
  const rows = claimed ?? [];
  let sent = 0;
  let failed = 0;

  const markFailed = async (id: string, error: string) => {
    await admin.from("appointment_notifications").update({ status: "failed", error }).eq("id", id);
  };

  for (const row of rows) {
    try {
      const cfg = TYPE_CONFIG[row.type];
      if (!cfg) {
        await markFailed(row.id, `unknown_type:${row.type}`);
        failed++;
        continue;
      }

      // 1. JOIN — appointment. `location` embebe el lugar DEL TURNO (F-LOCATIONS
      // D14, vía appointments.location_id → locations.id) en la MISMA query —
      // sin round-trip extra. null si el turno no tiene lugar asignado (legacy /
      // reservado antes de F-LOCATIONS).
      const { data: appt } = await admin
        .from("appointments")
        .select(
          "id, patient_id, doctor_id, clinic_id, appointment_date, start_time, status, location_id, location:locations(name, address)",
        )
        .eq("id", row.appointment_id)
        .maybeSingle();
      if (!appt) {
        await markFailed(row.id, "appointment_not_found");
        failed++;
        continue;
      }

      // Paciente (destinatario). Sin email → no se puede mandar.
      const { data: patient } = await admin
        .from("profiles")
        .select("full_name, email")
        .eq("id", appt.patient_id)
        .maybeSingle();
      if (!patient || !patient.email) {
        await markFailed(row.id, "patient_email_missing");
        failed++;
        continue;
      }

      // Médico: nombre (profiles, PK-sharing doctors.id=profiles.id) + especialidad (doctors).
      let doctorName = "";
      let specialty = "";
      if (appt.doctor_id) {
        const { data: docProfile } = await admin
          .from("profiles")
          .select("full_name")
          .eq("id", appt.doctor_id)
          .maybeSingle();
        const { data: docRow } = await admin
          .from("doctors")
          .select("specialty")
          .eq("id", appt.doctor_id)
          .maybeSingle();
        doctorName = docProfile?.full_name ?? "";
        specialty = docRow?.specialty ?? "";
      }

      // Clínica (name / address / phone) + TODOS sus lugares (F-LOCATIONS D14).
      // clinic_id denormalizado en la cola. `locations` se trae completo (sin
      // filtro server-side por is_default) y se resuelve el principal en JS —
      // misma cantidad de round-trips que antes, evita depender de la semántica
      // de filtro-sobre-embed de PostgREST para algo tan chico (típicamente 1-3
      // lugares por clínica).
      const { data: clinic } = await admin
        .from("clinics")
        .select("name, address, phone, locations(name, address, is_default)")
        .eq("id", appt.clinic_id ?? row.clinic_id)
        .maybeSingle();
      const clinicName = clinic?.name ?? "";
      const clinicAddress = clinic?.address ?? "";
      const clinicPhone = clinic?.phone ?? "";

      // F-LOCATIONS D14 — cadena única de fallback para el "Lugar" del email +
      // .ics: lugar del turno → lugar principal de la clínica (is_default) →
      // clinics.address → "" (mismo último recurso que ya existía). Mismo
      // formato "Nombre — Dirección" que usa el frontend (resolveLocationDisplay
      // en Reservar.jsx / DashboardPaciente.jsx / Calendario.jsx) — ninguno de
      // los dos pasos que arriba pueden fallar (query sin `error` chequeado,
      // mismo estilo que el resto del archivo) tira excepción: en el peor caso
      // `clinic`/`appt.location` quedan undefined y la cadena degrada sola hasta
      // clinicAddress o "", el mail sale igual (nunca se bloquea el envío).
      // supabase-js sin Database generics no puede inferir la cardinalidad real
      // del embed desde el string del select — tipa TODO embed como array. En
      // runtime `location_id` es FK many-to-one (appointments → locations), así
      // que PostgREST siempre devuelve un objeto único o null (verificado contra
      // el schema local vía REST directo), nunca un array. Cast explícito para
      // reflejar el shape real sin arrastrar Database types a todo el archivo.
      const apptLocation = appt.location as unknown as
        | { name: string; address: string | null }
        | null;
      const defaultLocation = (clinic?.locations ?? []).find((l) => l.is_default);
      const placeDisplay = apptLocation?.name
        ? formatPlace(apptLocation.name, apptLocation.address)
        : defaultLocation?.name
        ? formatPlace(defaultLocation.name, defaultLocation.address)
        : clinicAddress;

      // 2/3. Variables del template + render. renderTemplate escapa HTML los valores.
      const vars = {
        patientName: patient.full_name ?? "",
        clinicName,
        clinicAddress: placeDisplay,
        clinicPhone,
        doctorName,
        specialty,
        appointmentDate: formatDateAR(appt.appointment_date),
        appointmentTime: timeHHMM(appt.start_time),
      };
      const html = renderTemplate(cfg.html, vars);

      // 4. .ics SOLO en la confirmación. Organizer = clínica (CN) + remitente
      //    global RESEND_FROM_EMAIL (DECISIÓN F09.5a, opción (i); clinics.sender_email
      //    queda dormida, su activación es mejora posterior — §7 del doc).
      let attachments: { filename: string; content: string }[] | undefined;
      let icsBytes = 0;
      if (cfg.withIcs) {
        // Duración del .ics: slot_duration del bloque del turno, fallback 30.
        // Réplica de la lógica del front (Turnos.jsx ~318-334), anclada a la
        // fecha/hora del turno (no a "ahora").
        let durationMinutes = 30;
        if (appt.doctor_id) {
          const [dy, dm, dd] = appt.appointment_date.split("-").map(Number);
          const dow = new Date(Date.UTC(dy, dm - 1, dd)).getUTCDay();
          const { data: blocks } = await admin
            .from("schedules")
            .select("start_time, end_time, slot_duration")
            .eq("doctor_id", appt.doctor_id)
            .eq("day_of_week", dow);
          const startMins = toMinutes(appt.start_time);
          const block = (blocks ?? []).find(
            (b: { start_time: string; end_time: string; slot_duration: number }) =>
              toMinutes(b.start_time) <= startMins && startMins < toMinutes(b.end_time),
          );
          durationMinutes = block?.slot_duration || 30;
        }
        const summary = `Turno - ${clinicName}${specialty ? ` (${specialty})` : ""}`;
        const ics = buildAppointmentIcs({
          appointmentId: appt.id,
          startDateAR: appt.appointment_date,
          startTime: appt.start_time,
          durationMinutes,
          summary,
          location: placeDisplay,
          organizerName: clinicName,
          organizerEmail: fromEmail,
          attendeeEmail: patient.email,
        });
        icsBytes = new TextEncoder().encode(ics).length;
        attachments = [{ filename: "turno.ics", content: toBase64Utf8(ics) }];
      }

      if (debug) {
        // Estructura del payload — SIN PHI: email enmascarado, sin html ni .ics.
        console.log("[dispatch-notifications] payload", {
          notification_id: row.id,
          type: row.type,
          flow: cfg.flow,
          to: maskEmail(patient.email),
          subject: cfg.subject(clinicName),
          hasIcs: !!attachments,
          icsFilename: attachments?.[0]?.filename ?? null,
          icsBytes,
          htmlBytes: new TextEncoder().encode(html).length,
        });
      }

      // 5. Enviar. tags: flow (para resend-webhook) + notification_id (mapear message_id).
      const result = await sendEmail({
        to: patient.email,
        subject: cfg.subject(clinicName),
        html,
        ...(attachments ? { attachments } : {}),
        tags: [
          { name: "flow", value: cfg.flow },
          { name: "notification_id", value: row.id },
        ],
      });

      // 6. Transición de estado.
      if (result.success) {
        await admin
          .from("appointment_notifications")
          .update({
            status: "sent",
            sent_at: new Date().toISOString(),
            resend_message_id: result.messageId,
          })
          .eq("id", row.id);
        sent++;
      } else {
        // Solo el code (sin PHI): ej. RESEND_API_ERROR / MISSING_CONFIG / NETWORK_ERROR.
        await markFailed(row.id, result.code);
        failed++;
      }
    } catch (_err) {
      // Mensaje genérico: el error de una fila no debe filtrar datos ni cortar el lote.
      await markFailed(row.id, "dispatch_exception");
      failed++;
      captureBusinessEvent("dispatch-notifications row failed", "error", {
        notificationId: row.id,
        type: row.type,
      });
    }
  }

  return jsonResponse({ processed: rows.length, sent, failed }, 200, cors);
}));
