-- Fix AUDIT-POST-F-TURNO-DUR §1.1 (severidad baja, aprobado por el Arquitecto).
--
-- get_occupied_slots (20260713170500_f_turno_dur_get_occupied_slots_rpc.sql)
-- resolvía clinic_id con una subquery escalar `LIMIT 1` sin `ORDER BY` para el
-- mismo puente user_id/id = auth.uid() que ya usan schedules_select_patient y
-- system_settings_select_patient (20260604121313_FRLS_01_staff_clinic_id_scoping.sql:392-415).
-- `LIMIT 1` sin `ORDER BY` no garantiza determinismo si auth.uid() matchea dos
-- filas de profiles (paciente multi-clínica, tech-debt-md.md #28/#29). Este fix
-- alinea al patrón `IN` ya establecido, semánticamente más robusto porque no
-- depende de qué fila "gana" el LIMIT 1.
--
-- Sin cambio de comportamiento para el caso mono-clínica (caller con una sola
-- fila de profiles matcheando auth.uid(), el caso normal): IN con un único
-- clinic_id es equivalente a = con ese mismo valor. Solo cambia la resolución
-- en el caso raro multi-clínica, donde ahora matchea CUALQUIERA de las
-- clínicas legítimas del caller (antes, una sola y no determinística).
--
-- CREATE OR REPLACE FUNCTION preserva REVOKE/GRANT existentes; se re-declaran
-- igual para que esta migración sea autocontenida.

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
    AND a.clinic_id IN (
      SELECT p.clinic_id FROM public.profiles p
      WHERE p.user_id = auth.uid() OR p.id = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.get_occupied_slots(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_occupied_slots(uuid, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_occupied_slots(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_occupied_slots(uuid, date) TO service_role;
