-- =====================================================================
-- F-LOCATIONS.1 — Lugares de Atención: tabla + RLS + FKs (RESTRICT) +
-- backfill del lugar default + whitelist de auditoría (D12) + extensión de
-- guardar_agenda_medico (location_id por bloque + guard tenant↔lugar +
-- validación de solape server-side, D10) + fix de comentario stale.
-- =====================================================================
-- Insumos: docs/features/active/F-LOCATIONS.md §4 (diseño, D1-D13) +
--   docs/audits/AUDIT-F-LOCATIONS-as-is.md (AS-IS + Addendum 3, delta-audit
--   post F-TURNO-DUR/F-COBERTURAS, 2026-07-15).
--
-- Decisiones cerradas para esta tarjeta (F-LOCATIONS.md §7):
--   D1: espontánea/sobreturno hereda del bloque vigente; sin bloque →
--       lugar default de la clínica.
--   D2: bloqueos → location_id NULL siempre (agenda del médico, no de un
--       lugar). appointments.location_id queda nullable a perpetuidad.
--   D7: herencia snapshot — appointments.location_id se copia del bloque al
--       reservar, NUNCA recalculado en vivo.
--   D8: el lugar NUNCA entra en claves de disponibilidad — el solape sigue
--       siendo global por médico. unique_appointment_slot y el EXCLUDE de
--       F-TURNO-DUR quedan intactos, la validación de D10 (abajo) es ciega
--       a location_id.
--   D10: guardar_agenda_medico rechaza (a) bloques con start_time >=
--       end_time y (b) dos bloques del mismo day_of_week cuyos rangos
--       [start_time, end_time) se intersecten — misma semántica que
--       validateDay (src/lib/schedules.js), pero server-side. Se ABSORBE en
--       esta tarjeta (decisión del Arquitecto: cero tech-debt nueva).
--   D11: convergencia local/staging — el backfill de esta migración corre
--       sobre clinics vacía en el db reset (el seed corre después, Addendum
--       3 §D3.7); el módulo de seed 01b-locations.mjs (fuera de esta
--       migración) replica la misma regla para las clínicas sembradas.
--   D12: la whitelist de handle_audit_log() suma 'location_id' Y
--       'duration_minutes' (gap heredado de F-TURNO-DUR, Addendum 3 §D3.2)
--       en la MISMA línea, en la MISMA migración que la columna.
--
-- RLS de locations — molde calcado de schedules (FRLS_01,
-- 20260604121313_FRLS_01_staff_clinic_id_scoping.sql:212-222,384-399):
-- locations_select (staff, get_staff_clinic_id), locations_select_patient
-- (paciente, patrón dual user_id/id), locations_manage (ADMIN/OWNER,
-- excluye RECEPCIONISTA deliberadamente — mismo criterio que
-- schedules_manage).
--
-- FKs con ON DELETE RESTRICT (filosofía F-BUG11: desactivar, no borrar — la
-- UI de FLOC.2 solo ofrecerá is_active=false, nunca DELETE de un lugar
-- referenciado).
--
-- Auditoría: handle_audit_log() se recrea reproduciendo el cuerpo íntegro
--   vigente (20260707150000_FLABORDERS1_lab_schema_rls_rpc_audit.sql:282-415,
--   confirmado sin redefiniciones posteriores) + el único cambio real: la
--   whitelist de 'appointments' suma 'location_id' y 'duration_minutes'.
--
-- guardar_agenda_medico se recrea reproduciendo el cuerpo íntegro vigente
--   (20260630195400_twriteintegrity_p1_1a_rpc_guardar_agenda_medico.sql,
--   sin cambios desde el 2026-06-30 confirmado en Addendum 3 §D3.5) + 3
--   agregados: location_id por bloque, guard tenant↔lugar (sin validar
--   is_active — casuística 9, F-LOCATIONS.md §4.3), validación de solape
--   D10 (arriba).
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Tabla public.locations
-- ---------------------------------------------------------------------
CREATE TABLE public.locations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES public.clinics(id),
  name        text NOT NULL,
  address     text,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_locations_clinic_id ON public.locations (clinic_id);

COMMENT ON TABLE public.locations IS
  'Lugares de Atención por clínica, F-LOCATIONS. Un médico puede atender en '
  'más de un lugar (D7 en schedules.location_id, herencia snapshot en '
  'appointments.location_id); DELETE bloqueado por FK RESTRICT — desactivar '
  '(is_active=false), no borrar (molde F-BUG11).';

-- ---------------------------------------------------------------------
-- 2) RLS — molde calcado de schedules (FRLS_01)
-- ---------------------------------------------------------------------
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "locations_select" ON public.locations
  FOR SELECT
  USING (clinic_id = public.get_staff_clinic_id());

-- Paciente (lectura — cartilla pública para poder ver/elegir lugar al reservar)
CREATE POLICY "locations_select_patient" ON public.locations
  FOR SELECT
  USING (
    clinic_id IN (
      SELECT clinic_id FROM public.profiles
      WHERE user_id = auth.uid() OR id = auth.uid()
    )
  );

-- ADMIN/OWNER (gestión completa). RECEPCIONISTA queda fuera, deliberado,
-- mismo criterio que schedules_manage.
CREATE POLICY "locations_manage" ON public.locations
  FOR ALL
  USING (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  )
  WITH CHECK (
    (get_my_role() = ANY (ARRAY['ADMIN'::text, 'OWNER'::text]))
    AND (clinic_id = public.get_staff_clinic_id())
  );

-- ---------------------------------------------------------------------
-- 3) FKs nullable: schedules.location_id, appointments.location_id
-- ---------------------------------------------------------------------
ALTER TABLE public.schedules
  ADD COLUMN location_id uuid NULL REFERENCES public.locations(id) ON DELETE RESTRICT;

CREATE INDEX idx_schedules_location_id ON public.schedules (location_id);

COMMENT ON COLUMN public.schedules.location_id IS
  'Lugar de Atención asignado a este bloque de agenda (F-LOCATIONS). NULL = '
  'bloque legacy sin lugar asignado (fallback a clinics.address en la UI). '
  'El solape entre bloques del mismo médico sigue siendo global, ciego a '
  'esta columna (D8).';

ALTER TABLE public.appointments
  ADD COLUMN location_id uuid NULL REFERENCES public.locations(id) ON DELETE RESTRICT;

CREATE INDEX idx_appointments_location_id ON public.appointments (location_id);

COMMENT ON COLUMN public.appointments.location_id IS
  'Snapshot del lugar heredado del bloque al reservar; NULL = legacy/bloqueo, '
  'display con fallback a clinics.address.';

-- ---------------------------------------------------------------------
-- 4) Backfill del lugar default (camino PROD, D11): 1 location por clínica
--    ya existente, name/address desde clinics. Idempotente (WHERE NOT
--    EXISTS). NO backfillea schedules.location_id ni appointments.location_id
--    — quedan NULL a propósito (casuística 5 / D7). En db reset local/
--    staging esta INSERT corre sobre clinics vacía (D3.7) — la convergencia
--    de esos entornos la aporta scripts/seed/01b-locations.mjs, fuera de
--    esta migración.
-- ---------------------------------------------------------------------
INSERT INTO public.locations (clinic_id, name, address)
SELECT c.id, c.name, c.address
FROM public.clinics c
WHERE NOT EXISTS (SELECT 1 FROM public.locations l WHERE l.clinic_id = c.id);

-- ---------------------------------------------------------------------
-- 5) Whitelist de auditoría (D12) — handle_audit_log(): cuerpo íntegro
--    vigente (20260707150000_FLABORDERS1_lab_schema_rls_rpc_audit.sql:282-415,
--    sin redefiniciones posteriores confirmadas), único cambio real: el
--    array de 'appointments' suma 'location_id' y 'duration_minutes'
--    (absorbe el gap heredado de F-TURNO-DUR, Addendum 3 §D3.2). Todo lo
--    demás es texto idéntico.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_audit_log()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
  v_target_id       UUID;
  v_clinic_id       UUID;
  v_metadata        JSONB := '{}'::jsonb;
  v_whitelist       TEXT[];
  v_before          JSONB;
  v_after           JSONB;
  v_changed_columns JSONB;
BEGIN
  -- Whitelist de metadata por tabla (D1): nunca la fila completa. Tabla sin
  -- entrada explícita -> whitelist vacía -> metadata '{}' (fail-closed: no
  -- filtrar nada es más seguro que exponer todo).
  v_whitelist := CASE TG_TABLE_NAME
    WHEN 'appointments' THEN
      ARRAY['doctor_id','patient_id','appointment_date','start_time','status','tipo','es_sobreturno','duration_minutes','location_id']
    WHEN 'consultations' THEN
      ARRAY['appointment_id','patient_id','doctor_id','is_private','restricted_at','restricted_by']
    WHEN 'profiles' THEN
      ARRAY['role','clinic_id','deactivated_at','deactivated_by']
    WHEN 'nutrition_measurements' THEN
      ARRAY['patient_id','clinic_id','consultation_id','doctor_id','created_at']
    WHEN 'studies_and_results' THEN
      ARRAY['patient_id','consultation_id','clinic_id','study_type','study_date']
    WHEN 'lab_orders' THEN
      ARRAY['estado','origen_tipo','doctor_id','completada_el','completada_por','clinic_id']
    WHEN 'lab_order_items' THEN
      ARRAY['order_id','catalog_id','clinic_id']
    ELSE
      ARRAY[]::TEXT[]
  END;

  -- Resolver campos según operación. id/clinic_id existen en las 3 tablas
  -- auditadas (AS-IS §5) — acceso directo seguro, sin relación con el guard
  -- de profiles (no son columnas exclusivas de una tabla).
  IF (TG_OP = 'DELETE') THEN
    v_target_id := OLD.id;
    v_clinic_id := OLD.clinic_id;

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_before
      FROM jsonb_each(to_jsonb(OLD)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    v_metadata := jsonb_build_object('before', v_before);

  ELSIF (TG_OP = 'INSERT') THEN
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_after
      FROM jsonb_each(to_jsonb(NEW)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    v_metadata := jsonb_build_object('after', v_after);

  ELSE -- UPDATE
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_before
      FROM jsonb_each(to_jsonb(OLD)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
      INTO v_after
      FROM jsonb_each(to_jsonb(NEW)) AS kv(key, value)
      WHERE kv.key = ANY(v_whitelist);

    -- changed_columns: comparación OLD vs NEW COMPLETA (no acotada al
    -- whitelist) — solo nombres de columna, nunca valores.
    SELECT COALESCE(jsonb_agg(o.key ORDER BY o.key), '[]'::jsonb)
      INTO v_changed_columns
      FROM jsonb_each(to_jsonb(OLD)) AS o(key, value)
      JOIN jsonb_each(to_jsonb(NEW)) AS n(key, value) ON o.key = n.key
      WHERE o.value IS DISTINCT FROM n.value;

    v_metadata := jsonb_build_object(
      'before', v_before,
      'after', v_after,
      'changed_columns', v_changed_columns
    );
  END IF;

  -- Filtro para tabla profiles (BAJO-1, semántica preservada exactamente):
  -- saltar SOLO el UPDATE de fila no-PACIENTE sin cambio sensible (role /
  -- clinic_id / deactivated_at). El resto cae al logging existente:
  -- PACIENTE en cualquier op; no-PACIENTE INSERT/DELETE; no-PACIENTE UPDATE
  -- con cambio sensible.
  --
  -- GUARD SEGURO (AS-IS §1.b): a diferencia de BAJO-1, el acceso a
  -- NEW.role/OLD.role/OLD.clinic_id/NEW.clinic_id/OLD.deactivated_at/
  -- NEW.deactivated_at vive DENTRO de un IF cuya condición externa es
  -- ÚNICAMENTE TG_TABLE_NAME = 'profiles'. Para appointments/consultations
  -- ese IF externo da FALSE y el bloque interno nunca se alcanza, por lo
  -- que PL/pgSQL nunca intenta resolver esos campos contra el tuple
  -- descriptor de esas tablas (mismo patrón, probado seguro, del baseline
  -- pre-F01).
  IF (TG_TABLE_NAME = 'profiles') THEN
    IF (TG_OP = 'UPDATE'
        AND NEW.role <> 'PACIENTE'
        AND OLD.role           IS NOT DISTINCT FROM NEW.role
        AND OLD.clinic_id      IS NOT DISTINCT FROM NEW.clinic_id
        AND OLD.deactivated_at IS NOT DISTINCT FROM NEW.deactivated_at)
    THEN
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (
    auth.uid(),
    v_clinic_id,
    TG_OP,
    TG_TABLE_NAME,
    v_target_id,
    v_metadata
  );

  IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;

EXCEPTION WHEN OTHERS THEN
  -- TD-#42: fuera de alcance de esta tarjeta, se preserva byte-idéntico.
  RAISE WARNING 'handle_audit_log: fallo auditando % en % — %', TG_OP, TG_TABLE_NAME, SQLERRM;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

-- ---------------------------------------------------------------------
-- 6) RPC guardar_agenda_medico — cuerpo íntegro vigente
--    (20260630195400_twriteintegrity_p1_1a_rpc_guardar_agenda_medico.sql,
--    sin cambios desde el 2026-06-30, Addendum 3 §D3.5) + 3 agregados:
--    (i) location_id por bloque, (ii) guard tenant↔lugar (sin validar
--    is_active — casuística 9), (iii) validación de solape D10, ANTES de
--    tocar la tabla, ciega a lugar (D8). Se preserva SECURITY INVOKER, el
--    guard doctor↔tenant existente y el patrón full-replace (DELETE +
--    INSERT batch en una sola transacción, fix #37).
-- ---------------------------------------------------------------------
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
  v_clinic      uuid;
  v_bloque      jsonb;
  v_count       integer := 0;
  v_location_id uuid;
  v_bloques_arr jsonb[];
  v_n           integer;
  v_i           integer;
  v_j           integer;
  v_start_i     time;
  v_end_i       time;
  v_start_j     time;
  v_end_j       time;
  v_day_i       integer;
  v_day_j       integer;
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

  -- 3. F-LOCATIONS D10: validación de solape server-side, ANTES de tocar la
  --    tabla (misma semántica que validateDay en src/lib/schedules.js):
  --    (a) cada bloque individual con start_time >= end_time es inválido;
  --    (b) dos bloques del MISMO day_of_week cuyos rangos [start_time,
  --    end_time) se intersecten son inválidos. Global por médico-día, ciega
  --    a location_id (D8: el lugar nunca entra en claves de disponibilidad).
  SELECT array_agg(elem) INTO v_bloques_arr FROM jsonb_array_elements(p_bloques) AS elem;
  v_n := COALESCE(array_length(v_bloques_arr, 1), 0);

  FOR v_i IN 1..v_n LOOP
    v_start_i := (v_bloques_arr[v_i]->>'start_time')::time;
    v_end_i   := (v_bloques_arr[v_i]->>'end_time')::time;
    IF v_start_i >= v_end_i THEN
      RAISE EXCEPTION 'Bloque inválido: start_time debe ser menor que end_time (bloque % del payload)', v_i;
    END IF;
  END LOOP;

  FOR v_i IN 1..v_n LOOP
    FOR v_j IN (v_i + 1)..v_n LOOP
      v_day_i := (v_bloques_arr[v_i]->>'day_of_week')::int;
      v_day_j := (v_bloques_arr[v_j]->>'day_of_week')::int;

      IF v_day_i = v_day_j THEN
        v_start_i := (v_bloques_arr[v_i]->>'start_time')::time;
        v_end_i   := (v_bloques_arr[v_i]->>'end_time')::time;
        v_start_j := (v_bloques_arr[v_j]->>'start_time')::time;
        v_end_j   := (v_bloques_arr[v_j]->>'end_time')::time;

        IF v_start_i < v_end_j AND v_start_j < v_end_i THEN
          RAISE EXCEPTION 'Agenda inválida: los bloques % y % del payload solapan en day_of_week %', v_i, v_j, v_day_i;
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  -- 4. Full-replace: borrar la agenda actual del médico en esta clínica.
  DELETE FROM public.schedules
  WHERE doctor_id = p_doctor_id AND clinic_id = v_clinic;

  -- 5. Re-insertar los bloques del payload. Cada bloque se valida y castea
  --    explícitamente. clinic_id SIEMPRE = v_clinic (jamás del payload). La RLS de
  --    INSERT (schedules_manage WITH CHECK) valida igual por ser INVOKER.
  FOR v_bloque IN SELECT jsonb_array_elements(p_bloques)
  LOOP
    IF v_bloque->>'day_of_week' IS NULL THEN
      RAISE EXCEPTION 'Bloque inválido: day_of_week es obligatorio';
    END IF;

    -- F-LOCATIONS: lugar opcional por bloque + GUARD tenant↔lugar (mismo
    -- patrón que el guard doctor↔tenant del punto 2 — un bloque no puede
    -- apuntar a un lugar de otra clínica, casuística 11). Deliberadamente
    -- NO valida is_active: el full-replace reenvía en cada guardado TODOS
    -- los bloques del médico, incluidos los legacy con un lugar que se haya
    -- desactivado después — rechazarlos rompería el guardado (casuística 9).
    v_location_id := NULLIF(v_bloque->>'location_id', '')::uuid;

    IF v_location_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.locations
      WHERE id = v_location_id AND clinic_id = v_clinic
    ) THEN
      RAISE EXCEPTION 'El lugar % no pertenece a la clínica del usuario', v_location_id;
    END IF;

    INSERT INTO public.schedules (
      doctor_id, day_of_week, start_time, end_time,
      slot_duration, is_active, clinic_id, location_id
    ) VALUES (
      p_doctor_id,
      (v_bloque->>'day_of_week')::int,
      (v_bloque->>'start_time')::time,
      (v_bloque->>'end_time')::time,
      COALESCE((v_bloque->>'slot_duration')::int, 30),
      COALESCE((v_bloque->>'is_active')::boolean, true),
      v_clinic,
      v_location_id
    );

    v_count := v_count + 1;
  END LOOP;

  -- Sin datos sensibles: solo la cantidad de bloques persistidos.
  RETURN v_count;
END;
$function$;

COMMENT ON FUNCTION public.guardar_agenda_medico(uuid, jsonb) IS
  'T-WRITE-INTEGRITY P1.1 (fix #37) + F-LOCATIONS D10 (FLOC.1): canal ATÓMICO '
  'de guardado de agenda médica. Envuelve el full-replace (DELETE + INSERT '
  'batch) de schedules en una sola transacción ⇒ rollback total ante '
  'cualquier fallo. SECURITY INVOKER: la RLS schedules_manage (ADMIN/OWNER '
  'del mismo tenant) sigue siendo la barrera de authz; la función agrega '
  'atomicidad + guard de integridad doctor↔tenant + guard tenant↔lugar '
  '(location_id, si viene, debe pertenecer a la clínica del caller, sin '
  'validar is_active — casuística 9) + validación de solape server-side por '
  'médico-día (D10, ciega a lugar, D8). clinic_id derivado de '
  'get_staff_clinic_id(), nunca del payload.';

-- ── Post-guard (estilo del repo): sigue existiendo y sigue SECURITY INVOKER ──
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'guardar_agenda_medico'
      AND p.prosecdef = false  -- false = SECURITY INVOKER
  ) THEN
    RAISE EXCEPTION 'POST-GUARD FLOC.1: guardar_agenda_medico() ausente o no es SECURITY INVOKER';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------
-- 7) Fix de comentario stale de clinics.address (§7.3 del audit original):
--    la feature de recetas fue eliminada
--    (20260604151155_drop_prescriptions_table_and_bucket.sql); nueva
--    semántica: fallback de dirección para turnos/bloques sin lugar (D1/D2/
--    casuística 5).
-- ---------------------------------------------------------------------
COMMENT ON COLUMN public.clinics.address IS
  'Domicilio de referencia de la clínica; fallback de dirección para '
  'turnos/bloques sin lugar asignado (F-LOCATIONS).';

COMMIT;
