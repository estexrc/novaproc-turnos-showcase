-- Bloquea INSERT/UPDATE de turnos con fecha anterior a hoy en hora de Argentina.
-- Decisión de producto (Mayo 2026): la clínica no requiere carga retroactiva.
-- NOT VALID: existen 38 filas históricas pre-fix que no se validan contra este
-- constraint. Solo aplica a INSERTs y UPDATEs futuros.

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_date_not_past;
ALTER TABLE appointments
ADD CONSTRAINT appointments_date_not_past
CHECK (
  appointment_date >= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
) NOT VALID;
