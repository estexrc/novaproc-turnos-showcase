-- =============================================================================
-- F13.1 — Métricas para médicos: índices + 3 RPCs de soporte del Dashboard
-- Fecha: 2026-07-20
--
-- Expand-only, idempotente. Molde de contrato calcado de get_turnos_counts
-- (20260622120000_perf2_get_turnos_counts.sql): SET search_path = '' + REVOKE
-- de PUBLIC/anon + GRANT a authenticated. A diferencia de get_turnos_counts
-- (SECURITY DEFINER), estas 3 RPCs son SECURITY INVOKER — mismo patrón que
-- guardar_agenda_medico/set_default_location: la RLS de appointments/schedules
-- sigue siendo la barrera real de autorización, la función solo agrega.
-- clinic_id SIEMPRE derivado de public.get_staff_clinic_id() adentro de la
-- función (nunca por parámetro); p_doctor_id es un filtro de agregación
-- opcional, no un límite de seguridad (RLS "Vision multidisciplinaria de
-- turnos" ya da a todo el staff, incl. MEDICO, visión clinic-wide).
--
-- status='BLOCKED' siempre excluido de get_dashboard_kpis/get_turnos_series.
-- 'COMPLETADO' va en su propia columna (turnos_completado), nunca mezclado
-- con ATENDIDO.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Índices de soporte (F13.1) — lecturas por rango de fecha, clinic-wide y
-- por médico. IF NOT EXISTS: idempotente si ya corrió parcialmente.
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_appointments_clinic_date
  ON public.appointments (clinic_id, appointment_date);

CREATE INDEX IF NOT EXISTS idx_appointments_doctor_date
  ON public.appointments (doctor_id, appointment_date);

-- -----------------------------------------------------------------------------
-- get_dashboard_kpis — counts crudos de turnos por estado + pacientes únicos
-- atendidos, en una ventana [p_from, p_to], acotado a la clínica del caller
-- y opcionalmente a un médico.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_dashboard_kpis(
  p_from date,
  p_to date,
  p_doctor_id uuid DEFAULT NULL
)
 RETURNS TABLE (
   turnos_confirmado bigint,
   turnos_pendiente bigint,
   turnos_asistio bigint,
   turnos_atendido bigint,
   turnos_falto bigint,
   turnos_cancelado bigint,
   turnos_completado bigint,
   pacientes_unicos_atendido bigint
 )
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
  SELECT
    count(*) FILTER (WHERE a.status = 'CONFIRMADO')                        AS turnos_confirmado,
    count(*) FILTER (WHERE a.status = 'PENDIENTE')                         AS turnos_pendiente,
    count(*) FILTER (WHERE a.status = 'ASISTIÓ')                           AS turnos_asistio,
    count(*) FILTER (WHERE a.status = 'ATENDIDO')                          AS turnos_atendido,
    count(*) FILTER (WHERE a.status = 'FALTÓ')                             AS turnos_falto,
    count(*) FILTER (WHERE a.status = 'CANCELADO')                         AS turnos_cancelado,
    count(*) FILTER (WHERE a.status = 'COMPLETADO')                        AS turnos_completado,
    count(DISTINCT a.patient_id) FILTER (WHERE a.status = 'ATENDIDO')      AS pacientes_unicos_atendido
  FROM public.appointments a
  WHERE a.appointment_date BETWEEN p_from AND p_to
    AND a.clinic_id = public.get_staff_clinic_id()
    AND a.status <> 'BLOCKED'
    AND (p_doctor_id IS NULL OR a.doctor_id = p_doctor_id);
$function$;

REVOKE ALL ON FUNCTION public.get_dashboard_kpis(date, date, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_dashboard_kpis(date, date, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_kpis(date, date, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- get_turnos_series — turnos por estado (p_status, default 'ATENDIDO') por
-- bucket (semana|mes), buckets vacíos rellenados a 0 vía generate_series.
-- p_bucket y p_status whitelisted por CASE/IN — nunca interpolados (F13.5:
-- el gráfico de evolución pasa a ser mono-serie seleccionable por pills en
-- vez de estar fijo en ATENDIDO).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_turnos_series(
  p_from date,
  p_to date,
  p_bucket text,
  p_status text DEFAULT 'ATENDIDO',
  p_doctor_id uuid DEFAULT NULL
)
 RETURNS TABLE (
   bucket date,
   cantidad integer
 )
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE
  v_trunc_unit text;
  v_step interval;
BEGIN
  CASE p_bucket
    WHEN 'week' THEN
      v_trunc_unit := 'week';
      v_step := interval '1 week';
    WHEN 'month' THEN
      v_trunc_unit := 'month';
      v_step := interval '1 month';
    ELSE
      RAISE EXCEPTION 'p_bucket inválido: % (esperado ''week'' o ''month'')', p_bucket;
  END CASE;

  IF p_status NOT IN ('CONFIRMADO', 'PENDIENTE', 'ASISTIÓ', 'ATENDIDO', 'FALTÓ', 'CANCELADO', 'COMPLETADO') THEN
    RAISE EXCEPTION 'p_status inválido: % (esperado CONFIRMADO, PENDIENTE, ASISTIÓ, ATENDIDO, FALTÓ, CANCELADO o COMPLETADO)', p_status;
  END IF;

  RETURN QUERY
  WITH buckets AS (
    SELECT generate_series(
      date_trunc(v_trunc_unit, p_from::timestamp),
      date_trunc(v_trunc_unit, p_to::timestamp),
      v_step
    )::date AS bucket
  ),
  counts AS (
    SELECT
      date_trunc(v_trunc_unit, a.appointment_date::timestamp)::date AS bucket,
      count(*)::integer AS cantidad
    FROM public.appointments a
    WHERE a.appointment_date BETWEEN p_from AND p_to
      AND a.clinic_id = public.get_staff_clinic_id()
      AND a.status = p_status
      AND (p_doctor_id IS NULL OR a.doctor_id = p_doctor_id)
    GROUP BY 1
  )
  SELECT b.bucket, COALESCE(c.cantidad, 0)::integer AS cantidad
  FROM buckets b
  LEFT JOIN counts c ON c.bucket = b.bucket
  ORDER BY b.bucket;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_turnos_series(date, date, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_turnos_series(date, date, text, text, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_turnos_series(date, date, text, text, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- get_ocupacion_agenda — minutos ofertados (agenda semanal × días del rango)
-- vs. ocupados (turnos on-grid activos) vs. bloqueados (status='BLOCKED').
-- Una sola fila. El % de ocupación se deriva en el front:
-- ocupados / NULLIF(ofertados - bloqueados, 0).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ocupacion_agenda(
  p_from date,
  p_to date,
  p_doctor_id uuid DEFAULT NULL
)
 RETURNS TABLE (
   minutos_ofertados integer,
   minutos_ocupados integer,
   minutos_bloqueados integer
 )
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
  WITH dias AS (
    SELECT generate_series(p_from, p_to, interval '1 day')::date AS dia
  ),
  ofertados AS (
    SELECT COALESCE(ROUND(SUM(
      EXTRACT(EPOCH FROM (s.end_time - s.start_time)) / 60
    )), 0)::integer AS total
    FROM dias d
    JOIN public.schedules s
      ON s.day_of_week = EXTRACT(DOW FROM d.dia)::integer
     AND s.is_active = true
     AND s.clinic_id = public.get_staff_clinic_id()
     AND (p_doctor_id IS NULL OR s.doctor_id = p_doctor_id)
  ),
  ocupados AS (
    SELECT COALESCE(SUM(a.duration_minutes), 0)::integer AS total
    FROM public.appointments a
    WHERE a.appointment_date BETWEEN p_from AND p_to
      AND a.clinic_id = public.get_staff_clinic_id()
      AND a.status NOT IN ('CANCELADO', 'BLOCKED')
      AND a.es_sobreturno = false
      AND (p_doctor_id IS NULL OR a.doctor_id = p_doctor_id)
  ),
  bloqueados AS (
    SELECT COALESCE(SUM(a.duration_minutes), 0)::integer AS total
    FROM public.appointments a
    WHERE a.appointment_date BETWEEN p_from AND p_to
      AND a.clinic_id = public.get_staff_clinic_id()
      AND a.status = 'BLOCKED'
      AND (p_doctor_id IS NULL OR a.doctor_id = p_doctor_id)
  )
  SELECT ofertados.total, ocupados.total, bloqueados.total
  FROM ofertados, ocupados, bloqueados;
$function$;

REVOKE ALL ON FUNCTION public.get_ocupacion_agenda(date, date, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ocupacion_agenda(date, date, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_ocupacion_agenda(date, date, uuid) TO authenticated;

COMMIT;
