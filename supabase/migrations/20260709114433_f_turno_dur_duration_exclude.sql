-- F-TURNO-DUR — FTD.1 — columna duration_minutes + backfill + EXCLUDE anti-overbooking.
-- Local-first (P1). NO se aplica a remoto en esta tarjeta (db push prohibido).
-- Referencias: docs/features/active/F-TURNO-DUR.md §4.2 Capa 1, D5/D11/D12/D13;
-- docs/audits/AUDIT-F-TURNO-DUR-as-is.md §3 (UNIQUE Bug #6 intacto) y §7 (criterio de derivación).

-- 1. Extensión requerida por el operador GIST sobre uuid (doctor_id) + tsrange.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 2. Columna aditiva, nullable en esta etapa (se backfillea antes de forzar NOT NULL — D11).
ALTER TABLE public.appointments
  ADD COLUMN duration_minutes integer;

-- 3. Backfill: mismo criterio que AUDIT-F-TURNO-DUR-as-is.md §7 —
--    contención en schedules por day_of_week (EXTRACT(DOW), misma convención 0=Domingo..6=Sábado
--    verificada en Postgres/JS/STRING_TO_DAY/CHECK de schedules) + start_time dentro de
--    [start_time, end_time) del bloque, SIN filtro is_active (el motor real de disponibilidad
--    tampoco lo filtra — divergencia motor-vs-render preexistente, hallazgo #6 del audit).
--    Fallback 30 si no hay bloque contenedor. Aplica a TODAS las filas (incluidos CANCELADO
--    y sobreturnos): la columna es NOT NULL para todos los estados.
UPDATE public.appointments a
SET duration_minutes = COALESCE(
  (
    SELECT s.slot_duration
    FROM public.schedules s
    WHERE s.doctor_id = a.doctor_id
      AND s.day_of_week = EXTRACT(DOW FROM a.appointment_date)::int
      AND a.start_time >= s.start_time
      AND a.start_time < s.end_time
    LIMIT 1
  ),
  30
)
WHERE a.duration_minutes IS NULL;

-- 4. NOT NULL + default para altas futuras que no seteen la columna explícitamente.
ALTER TABLE public.appointments
  ALTER COLUMN duration_minutes SET NOT NULL,
  ALTER COLUMN duration_minutes SET DEFAULT 30;

-- 5. Guarda de negocio: nunca 0 ni negativo.
ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_duration_positive CHECK (duration_minutes > 0);

-- 6. Barrera anti-overbooking a nivel intervalo (D5): excluye solapamientos de rango
--    [inicio, inicio + duración) por médico, con excepción de CANCELADO y es_sobreturno.
--    appointment_date + start_time → timestamp (operador inmutable); make_interval(mins => ...)
--    es IMMUTABLE en Postgres; tsrange(timestamp, timestamp) es IMMUTABLE — sin funciones
--    custom nuevas, todo con casts/operadores nativos inmutables como pide la tarjeta.
ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (
    doctor_id WITH =,
    tsrange(
      (appointment_date + start_time),
      (appointment_date + start_time + make_interval(mins => duration_minutes))
    ) WITH &&
  ) WHERE (status <> 'CANCELADO' AND es_sobreturno = false);

-- 7. unique_appointment_slot (Bug #6) se mantiene intacto — D13, no se toca en esta migración.
