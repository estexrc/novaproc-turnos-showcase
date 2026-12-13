-- F-TURNO-DUR — Fix post-smoke FTD.5 (S4) — RPC get_occupied_slots.
-- Bug CRÍTICO: el portal de pacientes ofrecía como libres slots ya ocupados por
-- OTROS pacientes. Causa raíz: generateAvailableSlots() (src/lib/slots.js) lee
-- 'appointments' directo; bajo sesión PACIENTE, RLS ("Pacientes pueden ver sus
-- propios turnos") solo devuelve turnos PROPIOS — la fila se filtra en silencio
-- (sin error), no "ve" los turnos de otros pacientes con ese médico y el motor
-- calcula todo como disponible. Preexistente desde F-RLS-PATIENT-SCOPING
-- (20260604121313_FRLS_01_staff_clinic_id_scoping.sql, 2026-06-04) — NO es
-- regresión de FTD.2. Antes de esa migración, 'get_my_clinic_id()' resolvía
-- clinic_id también para pacientes y la policy ALL "Vision multidisciplinaria
-- de turnos" les daba visión completa (el motor "andaba" por accidente, a costa
-- de exponer turnos de terceros — la fuga de PHI que esa migración cerró).
--
-- Fix: RPC SECURITY DEFINER de solo-disponibilidad. Devuelve ÚNICAMENTE
-- start_time + duration_minutes (sin patient_id/notes/status/price — cero PHI
-- de terceros). Clinic scope derivado server-side del propio perfil del caller
-- (mismo puente user_id/id = auth.uid() que schedules_select_patient /
-- system_settings_select_patient, ya usado para lecturas paciente-seguras),
-- nunca del clinic_id que manda el cliente. No abre ni modifica ninguna policy
-- existente de 'appointments' — puramente aditiva.
--
-- Referencias: docs/features/active/F-TURNO-DUR.md §7 D18; STOP de diseño
-- aprobado por el Arquitecto (2026-07-13, hallazgo smoke S4).
--
-- Residual aceptado (documentado, no explotable): si p_doctor_id pertenece a
-- otra clínica, la comparación de clinic_id no matchea → 0 filas ("fail-open"
-- informativo: el motor simplemente no descuenta nada, no revela si el médico
-- existe ni de qué clínica es). No es una vía de ataque real porque (a) el
-- INSERT de la reserva sigue detrás de la policy de escritura de 'appointments'
-- (clinic_id propio, verificado server-side vía RLS) — un turno crafteado
-- contra un doctor ajeno no puede persistirse; y (b) el portal (Reservar.jsx)
-- solo navega a doctor_id obtenidos de la cartilla ya filtrada por clínica
-- (doctors_select_patient), así que un doctor_id de otra clínica no es
-- alcanzable desde la UI, solo por manipulación directa de la URL/API, que ya
-- queda contenida por (a).

CREATE OR REPLACE FUNCTION public.get_occupied_slots(p_doctor_id uuid, p_date date)
RETURNS TABLE (start_time time, duration_minutes integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.start_time, a.duration_minutes
  FROM public.appointments a
  WHERE a.doctor_id = p_doctor_id
    AND a.appointment_date = p_date
    AND a.status <> 'CANCELADO'
    AND a.clinic_id = (
      SELECT p.clinic_id FROM public.profiles p
      WHERE p.user_id = auth.uid() OR p.id = auth.uid()
      LIMIT 1
    );
$$;

REVOKE ALL ON FUNCTION public.get_occupied_slots(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_occupied_slots(uuid, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_occupied_slots(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_occupied_slots(uuid, date) TO service_role;
