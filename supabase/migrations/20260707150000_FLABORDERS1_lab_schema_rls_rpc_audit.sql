-- =====================================================================
-- F-LAB-ORDERS.1 — capa de datos de Órdenes de Laboratorio y Resultados
-- =====================================================================
-- Insumos: docs/features/active/F-LAB-ORDERS.md §4 (diseño) +
--   docs/audits/AUDIT-F-LAB-ORDERS-as-is.md (AS-IS, read-only, 2026-07-07).
--
-- Decisiones cerradas para esta tarjeta:
--   D6: study_date = fecha del informe/estudio (no la de carga).
--   D7: reusar study_type/study_date existentes de studies_and_results
--       (AS-IS §1.8) en vez de crear columnas tipo/fecha nuevas.
--   D8: RPCs transaccionales en SECURITY INVOKER — la RLS de las tablas
--       nuevas es la barrera de autorización real; las funciones solo
--       aportan atomicidad + guards de integridad (molde
--       guardar_agenda_medico, AS-IS §5). clinic_id SIEMPRE derivado de
--       get_staff_clinic_id(), nunca del payload.
--   D9-lab: auditoría en las 3 tablas de datos (studies_and_results,
--       lab_orders, lab_order_items); lab_catalog excluido (no es PHI,
--       es catálogo de referencia global, precedente health_insurances).
--       Acceso de escritura/lectura MEDICO/OWNER + superadmin (D10);
--       sin policy DELETE en ninguna de las 4 tablas tocadas.
--
-- RLS — molde: doctors_select_staff (tabla doctors, vigente hoy) usa
--   exactamente "(clinic_id = get_staff_clinic_id()) OR is_superadmin()"
--   TO authenticated. Se replica esa forma y se le agrega la restricción
--   de rol MEDICO/OWNER (get_my_role() = ANY (ARRAY['MEDICO','OWNER'])) sobre
--   la rama de clínica (D10, F-LAB-ORDERS.1b) —
--   is_superadmin() sigue bypaseando clinic scoping (igual que en
--   doctors_select_staff / profiles SELECT). No se usa is_doctor_of_clinic()
--   (helper existente, AS-IS no la menciona): las policies restringen a
--   MEDICO/OWNER vía get_my_role() = ANY (ARRAY['MEDICO','OWNER']) (D10) —
--   el OWNER es dueño-profesional con acceso a la HCD como médico. Se usa
--   el array explícito (no is_doctor_of_clinic()) por determinismo y por
--   precedente de schedules_manage; unificar helpers queda como limpieza
--   cosmética futura.
--
-- Auditoría: handle_audit_log() se recrea reproduciendo el cuerpo íntegro
--   vigente (confirmado byte-idéntico contra pg_get_functiondef() en la
--   DB local antes de esta migración — PASO 0) + 3 entradas nuevas en el
--   CASE TG_TABLE_NAME. No se toca el guard de profiles, el EXCEPTION
--   WHEN OTHERS (TD-#42), search_path, ni SECURITY DEFINER.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) ALTER studies_and_results (0 filas, AS-IS §1 — riesgo cero, sin backfill)
-- ---------------------------------------------------------------------
ALTER TABLE public.studies_and_results
  ALTER COLUMN patient_id SET NOT NULL,
  ALTER COLUMN study_date SET NOT NULL,
  ALTER COLUMN study_type SET NOT NULL,
  ADD CONSTRAINT studies_and_results_study_type_check
    CHECK (study_type IN ('LABORATORIO', 'IMAGEN', 'OTRO'));

COMMENT ON COLUMN public.studies_and_results.study_date IS
  'Fecha del informe/estudio (D6, F-LAB-ORDERS), NO la fecha de carga en '
  'el sistema. Recibida del cliente como date — prohibido CURRENT_DATE/'
  'now() (familia de bugs #12/#36, servidor en UTC corre el día en AR).';

CREATE INDEX idx_studies_and_results_patient_id
  ON public.studies_and_results (patient_id);

-- RLS: DROP de las 4 policies actuales (clinic_id = get_staff_clinic_id(),
-- TO public — drift documentado en AS-IS §1.7) → 3 nuevas, TO authenticated,
-- sin DELETE, con restricción de rol MEDICO + bypass de superadmin.
DROP POLICY IF EXISTS "studies_and_results_select" ON public.studies_and_results;
DROP POLICY IF EXISTS "studies_and_results_insert" ON public.studies_and_results;
DROP POLICY IF EXISTS "studies_and_results_update" ON public.studies_and_results;
DROP POLICY IF EXISTS "studies_and_results_delete" ON public.studies_and_results;

CREATE POLICY "studies_and_results_select" ON public.studies_and_results
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

CREATE POLICY "studies_and_results_insert" ON public.studies_and_results
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

CREATE POLICY "studies_and_results_update" ON public.studies_and_results
  FOR UPDATE
  TO authenticated
  USING (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  )
  WITH CHECK (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

-- ---------------------------------------------------------------------
-- 2) lab_catalog — catálogo global de referencia, sin clinic_id.
--    Precedente: health_insurances (SELECT abierto a authenticated, sin
--    policies de escritura — solo migración/seed la modifica). Sin seed
--    en esta tarjeta (F-LAB-ORDERS.2, bloqueada hasta validar lista con
--    la médica).
-- ---------------------------------------------------------------------
CREATE TABLE public.lab_catalog (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre           text NOT NULL,
  unidad_sugerida  text,
  categoria        text,
  es_cualitativo   boolean NOT NULL DEFAULT false,
  activo           boolean NOT NULL DEFAULT true
);

COMMENT ON TABLE public.lab_catalog IS
  'Catálogo global de determinaciones de laboratorio (F-LAB-ORDERS.1). '
  'Sin clinic_id: data de referencia compartida entre clínicas, mismo '
  'precedente que health_insurances. Seed en F-LAB-ORDERS.2.';

ALTER TABLE public.lab_catalog ENABLE ROW LEVEL SECURITY;

CREATE POLICY "lab_catalog_select" ON public.lab_catalog
  FOR SELECT
  TO authenticated
  USING (true);

-- ---------------------------------------------------------------------
-- 3) lab_orders — extensión 1:1 de studies_and_results (PK compartida,
--    mismo patrón que doctors/patients/staff → profiles).
-- ---------------------------------------------------------------------
CREATE TABLE public.lab_orders (
  id                  uuid PRIMARY KEY REFERENCES public.studies_and_results(id) ON DELETE CASCADE,
  estado              text NOT NULL DEFAULT 'SOLICITADA'
                         CHECK (estado IN ('SOLICITADA', 'COMPLETA')),
  origen_tipo         text NOT NULL
                         CHECK (origen_tipo IN ('INTERNA', 'EXTERNA')),
  doctor_id           uuid REFERENCES public.doctors(id),
  laboratorio_origen  text,
  completada_el       date,
  completada_por      uuid REFERENCES public.profiles(id),
  clinic_id           uuid NOT NULL REFERENCES public.clinics(id),
  CONSTRAINT lab_orders_origen_doctor_check
    CHECK (origen_tipo = 'EXTERNA' OR doctor_id IS NOT NULL)
);

COMMENT ON TABLE public.lab_orders IS
  'Extensión 1:1 de studies_and_results para órdenes de laboratorio '
  '(F-LAB-ORDERS.1). Ciclo de vida: SOLICITADA -> COMPLETA (manual, D1). '
  'COMPLETA es inmutable a nivel DB (ver policy de UPDATE).';

CREATE INDEX idx_lab_orders_clinic_id ON public.lab_orders (clinic_id);

ALTER TABLE public.lab_orders ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------
-- 4) lab_order_items — detalle 1:N de lab_orders.
-- ---------------------------------------------------------------------
CREATE TABLE public.lab_order_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES public.lab_orders(id) ON DELETE CASCADE,
  catalog_id    uuid REFERENCES public.lab_catalog(id),
  nombre_libre  text,
  nombre        text NOT NULL,
  unidad        text,
  valor         text,
  clinic_id     uuid NOT NULL REFERENCES public.clinics(id),
  CONSTRAINT lab_order_items_catalog_or_libre_check
    CHECK (catalog_id IS NOT NULL OR nombre_libre IS NOT NULL)
);

COMMENT ON COLUMN public.lab_order_items.nombre IS
  'Snapshot del nombre al momento de crear la orden (copiado de '
  'lab_catalog.nombre o de nombre_libre). Si el catálogo cambia después, '
  'las órdenes históricas no se reescriben (Ley 26.529).';

CREATE INDEX idx_lab_order_items_order_id ON public.lab_order_items (order_id);
CREATE INDEX idx_lab_order_items_clinic_id ON public.lab_order_items (clinic_id);

ALTER TABLE public.lab_order_items ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------
-- 5) RLS de lab_orders y lab_order_items — mismo molde MEDICO del punto 1,
--    TO authenticated, sin DELETE.
-- ---------------------------------------------------------------------

-- 5.1 lab_orders
CREATE POLICY "lab_orders_select" ON public.lab_orders
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

CREATE POLICY "lab_orders_insert" ON public.lab_orders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

-- UPDATE: USING exige además estado = 'SOLICITADA' — orden COMPLETA
-- inmutable a nivel DB, incluso para superadmin (fix vía DB directa, no
-- vía este canal RLS-governed). WITH CHECK sin esa restricción: es
-- precisamente lo que permite el flip SOLICITADA -> COMPLETA en la RPC.
CREATE POLICY "lab_orders_update" ON public.lab_orders
  FOR UPDATE
  TO authenticated
  USING (
    (
      public.is_superadmin()
      OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
    )
    AND estado = 'SOLICITADA'
  )
  WITH CHECK (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

-- 5.2 lab_order_items — INSERT/UPDATE exigen vía EXISTS que la orden padre
-- sea del mismo tenant y esté en 'SOLICITADA'.
CREATE POLICY "lab_order_items_select" ON public.lab_order_items
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

CREATE POLICY "lab_order_items_insert" ON public.lab_order_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      public.is_superadmin()
      OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
    )
    AND EXISTS (
      SELECT 1 FROM public.lab_orders lo
      WHERE lo.id = lab_order_items.order_id
        AND lo.clinic_id = lab_order_items.clinic_id
        AND lo.estado = 'SOLICITADA'
    )
  );

CREATE POLICY "lab_order_items_update" ON public.lab_order_items
  FOR UPDATE
  TO authenticated
  USING (
    (
      public.is_superadmin()
      OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
    )
    AND EXISTS (
      SELECT 1 FROM public.lab_orders lo
      WHERE lo.id = lab_order_items.order_id
        AND lo.clinic_id = lab_order_items.clinic_id
        AND lo.estado = 'SOLICITADA'
    )
  )
  WITH CHECK (
    (
      public.is_superadmin()
      OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
    )
    AND EXISTS (
      SELECT 1 FROM public.lab_orders lo
      WHERE lo.id = lab_order_items.order_id
        AND lo.clinic_id = lab_order_items.clinic_id
        AND lo.estado = 'SOLICITADA'
    )
  );

-- ---------------------------------------------------------------------
-- 6) Auditoría — handle_audit_log(): cuerpo íntegro vigente (confirmado
--    byte-idéntico contra la DB local en PASO 0) + 3 entradas nuevas en
--    el CASE TG_TABLE_NAME. Único cambio real respecto de la versión
--    vigente: el bloque 1 (whitelist). Todo lo demás es texto idéntico.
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
      ARRAY['doctor_id','patient_id','appointment_date','start_time','status','tipo','es_sobreturno']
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

DROP TRIGGER IF EXISTS trg_audit_studies_and_results ON public.studies_and_results;
CREATE TRIGGER trg_audit_studies_and_results
  AFTER INSERT OR UPDATE OR DELETE ON public.studies_and_results
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

DROP TRIGGER IF EXISTS trg_audit_lab_orders ON public.lab_orders;
CREATE TRIGGER trg_audit_lab_orders
  AFTER INSERT OR UPDATE OR DELETE ON public.lab_orders
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

DROP TRIGGER IF EXISTS trg_audit_lab_order_items ON public.lab_order_items;
CREATE TRIGGER trg_audit_lab_order_items
  AFTER INSERT OR UPDATE OR DELETE ON public.lab_order_items
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

-- ---------------------------------------------------------------------
-- 7) RPCs transaccionales — SECURITY INVOKER (D8, molde guardar_agenda_medico,
--    AS-IS §5): la RLS de las tablas nuevas (punto 1/5) es la barrera de
--    autorización real (MEDICO/superadmin + tenant); estas funciones solo
--    aportan atomicidad (cabecera + extensión + N ítems en una transacción)
--    y guards de integridad. clinic_id SIEMPRE derivado server-side de
--    get_staff_clinic_id(), nunca del payload.
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.crear_orden_lab(
  p_patient_id         uuid,
  p_origen_tipo        text,
  p_doctor_id          uuid,
  p_laboratorio_origen text,
  p_study_date         date,
  p_items              jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_clinic       uuid;
  v_order_id     uuid;
  v_item         jsonb;
  v_catalog_id   uuid;
  v_nombre_libre text;
  v_nombre       text;
  v_unidad       text;
BEGIN
  -- 1. Clínica del caller (helper canónico; NULL para PACIENTE y no-staff).
  v_clinic := public.get_staff_clinic_id();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'El usuario no pertenece a una clínica válida';
  END IF;

  -- 2. GUARD DE INTEGRIDAD: el paciente pertenece al tenant. Filtro de rol
  --    explícito (Bug #5): un profile no-PACIENTE con el mismo id no debe
  --    poder colar una orden a su propio nombre.
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_patient_id AND clinic_id = v_clinic AND role = 'PACIENTE'
  ) THEN
    RAISE EXCEPTION 'El paciente no pertenece a la clínica del usuario';
  END IF;

  -- 3. GUARD: si INTERNA, el médico solicitante es obligatorio y del tenant.
  IF p_origen_tipo = 'INTERNA' THEN
    IF p_doctor_id IS NULL THEN
      RAISE EXCEPTION 'p_doctor_id es obligatorio para órdenes INTERNA';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.doctors
      WHERE id = p_doctor_id AND clinic_id = v_clinic
    ) THEN
      RAISE EXCEPTION 'El médico no pertenece a la clínica del usuario';
    END IF;
  END IF;

  -- 4. GUARD: al menos un ítem.
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'La orden debe incluir al menos un ítem';
  END IF;

  -- 5. Cabecera genérica (study_type fijo 'LABORATORIO' para esta RPC).
  INSERT INTO public.studies_and_results (patient_id, clinic_id, study_type, study_date)
  VALUES (p_patient_id, v_clinic, 'LABORATORIO', p_study_date)
  RETURNING id INTO v_order_id;

  -- 6. Extensión lab_orders (misma PK que la cabecera).
  INSERT INTO public.lab_orders (id, estado, origen_tipo, doctor_id, laboratorio_origen, clinic_id)
  VALUES (v_order_id, 'SOLICITADA', p_origen_tipo, p_doctor_id, p_laboratorio_origen, v_clinic);

  -- 7. Ítems — snapshot de nombre/unidad al momento de crear la orden.
  FOR v_item IN SELECT jsonb_array_elements(p_items)
  LOOP
    v_catalog_id   := (v_item->>'catalog_id')::uuid;
    v_nombre_libre := v_item->>'nombre_libre';

    IF v_catalog_id IS NOT NULL THEN
      SELECT nombre, unidad_sugerida INTO v_nombre, v_unidad
      FROM public.lab_catalog
      WHERE id = v_catalog_id AND activo = true;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'El ítem de catálogo % no existe o no está activo', v_catalog_id;
      END IF;
    ELSE
      IF v_nombre_libre IS NULL THEN
        RAISE EXCEPTION 'Ítem sin catalog_id debe incluir nombre_libre';
      END IF;

      v_nombre := v_nombre_libre;
      v_unidad := v_item->>'unidad';
    END IF;

    INSERT INTO public.lab_order_items (order_id, catalog_id, nombre_libre, nombre, unidad, clinic_id)
    VALUES (v_order_id, v_catalog_id, v_nombre_libre, v_nombre, v_unidad, v_clinic);
  END LOOP;

  RETURN v_order_id;
END;
$function$;

COMMENT ON FUNCTION public.crear_orden_lab(uuid, text, uuid, text, date, jsonb) IS
  'F-LAB-ORDERS.1: crea una orden de laboratorio (cabecera + extensión + N '
  'ítems) en una sola transacción. SECURITY INVOKER: la RLS de '
  'studies_and_results/lab_orders/lab_order_items (MEDICO + superadmin del '
  'tenant) es la barrera de authz; la función agrega atomicidad y guards de '
  'integridad (paciente y médico solicitante pertenecen al tenant del '
  'caller). clinic_id derivado de get_staff_clinic_id(), nunca del payload.';

REVOKE EXECUTE ON FUNCTION public.crear_orden_lab(uuid, text, uuid, text, date, jsonb) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.crear_orden_lab(uuid, text, uuid, text, date, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.guardar_resultados_lab(
  p_order_id           uuid,
  p_items              jsonb,
  p_marcar_completa    boolean,
  p_completada_el      date DEFAULT NULL,
  p_laboratorio_origen text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_clinic      uuid;
  v_estado      text;
  v_origen_tipo text;
  v_item        jsonb;
  v_item_id     uuid;
  v_valor       text;
  v_count       integer := 0;
BEGIN
  -- 1. Clínica del caller.
  v_clinic := public.get_staff_clinic_id();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'El usuario no pertenece a una clínica válida';
  END IF;

  -- 2. GUARD: la orden existe, es del tenant, y está SOLICITADA.
  SELECT estado, origen_tipo INTO v_estado, v_origen_tipo
  FROM public.lab_orders
  WHERE id = p_order_id AND clinic_id = v_clinic;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La orden % no existe o no pertenece a la clínica del usuario', p_order_id;
  END IF;

  IF v_estado <> 'SOLICITADA' THEN
    RAISE EXCEPTION 'La orden % ya está COMPLETA: no admite modificaciones', p_order_id;
  END IF;

  -- 3. ORDEN DE OPERACIONES OBLIGATORIO: ítems primero — las policies de
  --    lab_order_items (punto 5.2) exigen que la orden padre siga
  --    SOLICITADA en el momento del UPDATE.
  FOR v_item IN SELECT jsonb_array_elements(p_items)
  LOOP
    v_item_id := (v_item->>'id')::uuid;
    v_valor   := v_item->>'valor';

    UPDATE public.lab_order_items
    SET valor = v_valor
    WHERE id = v_item_id AND order_id = p_order_id AND clinic_id = v_clinic;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'El ítem % no pertenece a la orden %', v_item_id, p_order_id;
    END IF;

    v_count := v_count + 1;
  END LOOP;

  -- 4. laboratorio_origen — solo aplica a EXTERNA, todavía con la orden en
  --    SOLICITADA (debe ir antes del flip de estado).
  IF p_laboratorio_origen IS NOT NULL AND v_origen_tipo = 'EXTERNA' THEN
    UPDATE public.lab_orders
    SET laboratorio_origen = p_laboratorio_origen
    WHERE id = p_order_id AND clinic_id = v_clinic;
  END IF;

  -- 5. Flip de estado — SIEMPRE al final (ver punto 3). completada_por
  --    derivado server-side de auth.uid() (= profiles.id del caller, mismo
  --    criterio que get_my_role()/get_staff_clinic_id()).
  IF p_marcar_completa THEN
    IF p_completada_el IS NULL THEN
      RAISE EXCEPTION 'p_completada_el es obligatorio para marcar la orden como COMPLETA';
    END IF;

    UPDATE public.lab_orders
    SET estado = 'COMPLETA',
        completada_el = p_completada_el,
        completada_por = auth.uid()
    WHERE id = p_order_id AND clinic_id = v_clinic AND estado = 'SOLICITADA';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'No se pudo marcar la orden % como COMPLETA', p_order_id;
    END IF;
  END IF;

  RETURN v_count;
END;
$function$;

COMMENT ON FUNCTION public.guardar_resultados_lab(uuid, jsonb, boolean, date, text) IS
  'F-LAB-ORDERS.1: guarda valores de resultados sobre una orden SOLICITADA '
  '(parcial o con flip a COMPLETA) en una sola transacción. SECURITY '
  'INVOKER: misma barrera de authz que crear_orden_lab. Orden de '
  'operaciones interno (ítems -> laboratorio_origen -> flip de estado) es '
  'obligatorio porque las policies de lab_order_items exigen estado '
  'SOLICITADA en el momento de la escritura.';

REVOKE EXECUTE ON FUNCTION public.guardar_resultados_lab(uuid, jsonb, boolean, date, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.guardar_resultados_lab(uuid, jsonb, boolean, date, text) TO authenticated;

-- ── Post-guards (estilo del repo): ambas RPCs existen y son SECURITY INVOKER ──
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'crear_orden_lab'
      AND p.prosecdef = false  -- false = SECURITY INVOKER
  ) THEN
    RAISE EXCEPTION 'POST-GUARD F-LAB-ORDERS.1: crear_orden_lab() ausente o no es SECURITY INVOKER';
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'guardar_resultados_lab'
      AND p.prosecdef = false  -- false = SECURITY INVOKER
  ) THEN
    RAISE EXCEPTION 'POST-GUARD F-LAB-ORDERS.1: guardar_resultados_lab() ausente o no es SECURITY INVOKER';
  END IF;
END;
$$;

COMMIT;
