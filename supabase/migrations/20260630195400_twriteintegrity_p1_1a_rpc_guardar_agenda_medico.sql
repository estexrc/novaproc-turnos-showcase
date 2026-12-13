-- T-WRITE-INTEGRITY · P1.1a — RPC transaccional guardar_agenda_medico (fix atómico #37)
-- ============================================================================
-- PROBLEMA (#37): el guardado de la agenda de un médico hacía DELETE de schedules
-- + INSERT batch en DOS round-trips PostgREST separados, SIN transacción. Si el
-- INSERT fallaba tras el DELETE, el médico quedaba SIN agenda (estado corrupto).
--
-- FIX: esta RPC envuelve el full-replace (DELETE + INSERT batch) en una sola
-- transacción implícita (el cuerpo de la función). Cualquier fallo (RLS, NOT NULL,
-- bloque inválido) aborta la función ⇒ rollback TOTAL ⇒ los schedules previos del
-- médico quedan intactos. Ese es el corazón de #37.
--
-- SEGURIDAD — SECURITY INVOKER (decisión del Arquitecto):
--   - La RLS existente de `schedules` sigue siendo la barrera de autorización: la
--     policy `schedules_manage` (FOR ALL) ya exige get_my_role() ∈ {ADMIN,OWNER}
--     AND clinic_id = get_staff_clinic_id(). MEDICO/RECEPCIONISTA/PACIENTE quedan
--     vetados por esa policy en el DELETE/INSERT — esta función NO re-implementa
--     authz de rol y NO es SECURITY DEFINER.
--   - La función SOLO aporta (a) atomicidad y (b) un GUARD DE INTEGRIDAD que cierra
--     el gap que antes tapaba el front: que p_doctor_id pertenezca a la clínica del
--     caller.
--   - clinic_id se deriva SIEMPRE de get_staff_clinic_id() (server-side), NUNCA del
--     payload del cliente.
--
-- No hay UNIQUE en `schedules` (un médico puede tener varios bloques el mismo día):
-- por eso el patrón es full-replace, no upsert.
--
-- search_path = '' ⇒ refs schema-qualified (public.*). Las funciones built-in
-- (jsonb_array_elements, casts) viven en pg_catalog, que SIEMPRE está implícito en
-- el search_path aun vacío ⇒ se dejan sin calificar (mismo criterio que
-- gen_random_uuid en registrar_paciente_autoservicio).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.guardar_agenda_medico(
  p_doctor_id uuid,
  p_bloques   jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_clinic uuid;
  v_bloque jsonb;
  v_count  integer := 0;
BEGIN
  -- 1. Clínica del caller (helper canónico; retorna NULL para PACIENTE y no-staff).
  v_clinic := public.get_staff_clinic_id();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'El usuario no pertenece a una clínica válida';
  END IF;

  -- 2. GUARD DE INTEGRIDAD: el médico debe pertenecer a la clínica del caller.
  --    (Cierra el gap que el front tapaba. Bajo INVOKER, la RLS de `doctors`
  --     también acota este SELECT al tenant del caller — defensa redundante.)
  IF NOT EXISTS (
    SELECT 1 FROM public.doctors
    WHERE id = p_doctor_id AND clinic_id = v_clinic
  ) THEN
    RAISE EXCEPTION 'El médico no pertenece a la clínica del usuario';
  END IF;

  -- 3. Full-replace: borrar la agenda actual del médico en esta clínica.
  DELETE FROM public.schedules
  WHERE doctor_id = p_doctor_id AND clinic_id = v_clinic;

  -- 4. Re-insertar los bloques del payload. Cada bloque se valida y castea
  --    explícitamente. clinic_id SIEMPRE = v_clinic (jamás del payload). La RLS de
  --    INSERT (schedules_manage WITH CHECK) valida igual por ser INVOKER.
  FOR v_bloque IN SELECT jsonb_array_elements(p_bloques)
  LOOP
    IF v_bloque->>'day_of_week' IS NULL THEN
      RAISE EXCEPTION 'Bloque inválido: day_of_week es obligatorio';
    END IF;

    INSERT INTO public.schedules (
      doctor_id, day_of_week, start_time, end_time,
      slot_duration, is_active, clinic_id
    ) VALUES (
      p_doctor_id,
      (v_bloque->>'day_of_week')::int,
      (v_bloque->>'start_time')::time,
      (v_bloque->>'end_time')::time,
      COALESCE((v_bloque->>'slot_duration')::int, 30),
      COALESCE((v_bloque->>'is_active')::boolean, true),
      v_clinic
    );

    v_count := v_count + 1;
  END LOOP;

  -- Sin datos sensibles: solo la cantidad de bloques persistidos.
  RETURN v_count;
END;
$function$;

COMMENT ON FUNCTION public.guardar_agenda_medico(uuid, jsonb) IS
  'T-WRITE-INTEGRITY P1.1 (fix #37): canal ATÓMICO de guardado de agenda médica. '
  'Envuelve el full-replace (DELETE + INSERT batch) de schedules en una sola '
  'transacción ⇒ rollback total ante cualquier fallo (antes eran 2 round-trips sin '
  'transacción y un INSERT fallido dejaba al médico sin agenda). SECURITY INVOKER: '
  'la RLS schedules_manage (ADMIN/OWNER del mismo tenant) sigue siendo la barrera de '
  'authz; la función agrega atomicidad + guard de integridad (el médico pertenece a '
  'la clínica del caller) y deriva clinic_id de get_staff_clinic_id(), nunca del payload.';

-- Permisos: solo `authenticated` puede ejecutarla (la RLS hace el resto).
REVOKE EXECUTE ON FUNCTION public.guardar_agenda_medico(uuid, jsonb) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.guardar_agenda_medico(uuid, jsonb) TO authenticated;

-- ── Post-guard (estilo del repo): existe y es SECURITY INVOKER ───────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'guardar_agenda_medico'
      AND p.prosecdef = false  -- false = SECURITY INVOKER
  ) THEN
    RAISE EXCEPTION 'POST-GUARD P1.1a: guardar_agenda_medico() ausente o no es SECURITY INVOKER';
  END IF;
END;
$$;

COMMIT;
