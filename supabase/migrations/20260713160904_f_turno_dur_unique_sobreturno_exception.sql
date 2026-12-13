-- F-TURNO-DUR — D17 — alinear unique_appointment_slot (Bug #6) con las excepciones del EXCLUDE.
--
-- Problema: unique_appointment_slot (índice único parcial de Bug #6, migración
-- 20260608145209) solo exceptúa status='CANCELADO'. No exceptúa es_sobreturno, a
-- diferencia de appointments_no_overlap (EXCLUDE, D5, migración 20260709114433),
-- que sí lo hace. Confirmado en vivo durante el smoke S3 de FTD.5: una atención
-- espontánea (es_sobreturno=true) sobre un start_time ya ocupado por un turno
-- activo falla con 23505 contra este índice, aunque el EXCLUDE la permite por
-- diseño. Comportamiento roto preexistente desde 2026-06-08 (creación del índice),
-- ya señalado como riesgo en docs/audits/AUDIT-F-TURNO-DUR-as-is.md §1.4.
--
-- Solución (D17): recrear el índice con la misma excepción es_sobreturno = false
-- que ya tiene el EXCLUDE, sin tocar la excepción de CANCELADO. El índice se
-- mantiene (D13 — redundante para turnos normales pero no se dropea, decisión ya
-- tomada); esta migración solo lo alinea con D5.
--
-- Ver docs/features/active/F-TURNO-DUR.md §7 D17.

BEGIN;

DROP INDEX IF EXISTS unique_appointment_slot;

CREATE UNIQUE INDEX IF NOT EXISTS unique_appointment_slot
  ON public.appointments (doctor_id, appointment_date, start_time)
  WHERE status <> 'CANCELADO' AND es_sobreturno = false;

COMMIT;
