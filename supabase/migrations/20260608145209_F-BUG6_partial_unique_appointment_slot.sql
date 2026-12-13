-- F-BUG6: Convertir UNIQUE CONSTRAINT unique_appointment_slot en UNIQUE INDEX parcial
-- excluyendo filas con status='CANCELADO'.
--
-- Problema: Postgres no permite cláusula WHERE en UNIQUE CONSTRAINT, solo en
-- índices parciales. Como la cancelación es UPDATE status='CANCELADO' (no DELETE),
-- la fila sigue ocupando la tupla (doctor_id, appointment_date, start_time) y
-- bloquea cualquier reinserción en ese slot con error 23505.
--
-- Solución: drop del constraint + create del índice único parcial con el mismo
-- nombre. Backward-compatible total; sin pérdida de datos; race-safe.
--
-- Estados que SIGUEN ocupando la tupla (deseado): PENDIENTE, CONFIRMADO, ASISTIÓ,
-- ATENDIDO, FALTÓ, COMPLETADO, BLOCKED.
-- Estado que LIBERA la tupla: CANCELADO únicamente.
--
-- Ver docs/features/F-BUG6.md para detalle completo.

BEGIN;

ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS unique_appointment_slot;

CREATE UNIQUE INDEX IF NOT EXISTS unique_appointment_slot
  ON public.appointments (doctor_id, appointment_date, start_time)
  WHERE status <> 'CANCELADO';

COMMIT;
