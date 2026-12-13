-- =====================================================================
-- F-HCD-DOCS.1 — módulo de generación de documentos clínicos (registro
-- estructurado + PDF regenerado client-side, sin Storage)
-- =====================================================================
-- Insumos: docs/audits/AUDIT-HCD-DOCS-0.md (AS-IS, read-only, 2026-07-21) +
--   decisiones congeladas D1-D12 (ver docs/features/active/F-HCD-DOCS/PLANIFICACION.md).
--
-- Decisiones cerradas para esta tarjeta:
--   D1/D2/D11: clinical_documents es el registro; el PDF se regenera
--       client-side a partir de la fila (mismo patrón que lab_orders /
--       consultations). Sin Supabase Storage. Inmutabilidad post-emisión:
--       no se edita ni se borra, solo se anula (trigger BEFORE UPDATE).
--   D6: solo MEDICO y OWNER (mismos roles con acceso a HCD hoy).
--   D7: nuevas acciones DOCUMENT_ISSUED / DOCUMENT_ANNULLED en insert_audit_log.
--   D8: whitelist server-side de p_metadata en insert_audit_log (cierra la
--       brecha #3 del audit: hoy p_metadata no tiene ningún filtro).
--
-- RLS — molde: mismo patrón que lab_orders (FLABORDERS1, migración
--   20260707150000): "(clinic_id = get_staff_clinic_id() AND get_my_role() =
--   ANY (ARRAY['MEDICO','OWNER'])) OR is_superadmin()" para SELECT/INSERT.
--   UPDATE es MÁS restrictivo que el molde de lab_orders (ahí cualquier
--   MEDICO/OWNER del tenant podía editar mientras la orden seguía
--   SOLICITADA): acá la tarea pide explícitamente "UPDATE solo del autor y
--   solo para anular" — sin bypass de superadmin, decisión deliberada del
--   Arquitecto para que ni siquiera un rol elevado pueda mutar el contenido
--   de un documento ya emitido por otra persona; el camino de corrección es
--   "anular y emitir de nuevo" (D1/D2/D11), a cargo del propio autor.
--
-- Sin RPC transaccional: a diferencia de lab_orders (cabecera + extensión +
--   N ítems en una transacción), clinical_documents es una sola tabla — el
--   INSERT directo del cliente, gateado por RLS, es la barrera completa
--   (mismo patrón que nutrition_measurements, FHCDVERT2a). Los guards de
--   integridad (paciente del tenant con role=PACIENTE — Bug #5 — y médico
--   del tenant) que en lab_orders vivían en la RPC acá viven en el propio
--   WITH CHECK del INSERT vía EXISTS, porque no hay RPC donde ponerlos.
--
-- Auditoría: handle_audit_log() se recrea reproduciendo el cuerpo íntegro
--   vigente (idéntico a FLABORDERS1/20260707150000, la última CREATE OR
--   REPLACE de esta función) + 1 entrada nueva en el CASE TG_TABLE_NAME.
--   Whitelist de clinical_documents: patient_id, doctor_id, document_type,
--   annulled_at, annulled_by — NUNCA form_data (ahí vive el contenido
--   clínico del documento: diagnóstico, motivo, resumen, etc.).
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Tabla clinical_documents
-- ---------------------------------------------------------------------
CREATE TABLE public.clinical_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id      uuid NOT NULL REFERENCES public.clinics(id),
  patient_id     uuid NOT NULL REFERENCES public.profiles(id),
  doctor_id      uuid NOT NULL REFERENCES public.doctors(id),
  document_type  text NOT NULL
                   CHECK (document_type IN (
                     'REPOSO', 'APTITUD_FISICA', 'CONSTANCIA_ATENCION',
                     'INTERCONSULTA', 'INFORME_MEDICO'
                   )),
  form_data      jsonb NOT NULL,
  issued_at      timestamptz NOT NULL DEFAULT now(),
  annulled_at    timestamptz,
  annulled_by    uuid REFERENCES public.profiles(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clinical_documents_annulment_pair_check
    CHECK ((annulled_at IS NULL) = (annulled_by IS NULL))
);

COMMENT ON TABLE public.clinical_documents IS
  'F-HCD-DOCS.1: certificados/constancias/solicitudes emitidos desde la HCD '
  '(catálogo de 5 tipos hardcodeado en frontend, no tabla de plantillas). '
  'Registro estructurado; el PDF se regenera client-side a partir de la fila '
  '(sin Storage, D1/D2). Inmutable post-emisión: no se edita ni se borra, '
  'solo se anula (annulled_at/annulled_by) — ver trigger de abajo.';

COMMENT ON COLUMN public.clinical_documents.form_data IS
  'Contenido específico del tipo de documento (diagnóstico, días de reposo, '
  'motivo de interconsulta, etc.). PHI clínica — NUNCA entra a audit_logs '
  '(ver whitelist de handle_audit_log más abajo, excluida deliberadamente).';

COMMENT ON COLUMN public.clinical_documents.doctor_id IS
  'Médico/OWNER firmante. Para rol MEDICO, la policy de INSERT exige '
  'doctor_id = auth.uid() (no se puede emitir a nombre de otro médico); '
  'OWNER no tiene esa restricción (puede emitir documentos de la clínica).';

CREATE INDEX idx_clinical_documents_clinic_id ON public.clinical_documents (clinic_id);
CREATE INDEX idx_clinical_documents_patient_id ON public.clinical_documents (patient_id);
CREATE INDEX idx_clinical_documents_doctor_id ON public.clinical_documents (doctor_id);

ALTER TABLE public.clinical_documents ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------
-- 2) RLS
-- ---------------------------------------------------------------------

-- 2.1 SELECT — staff MEDICO/OWNER del tenant + superadmin (molde lab_orders_select).
CREATE POLICY "clinical_documents_select" ON public.clinical_documents
  FOR SELECT
  TO authenticated
  USING (
    public.is_superadmin()
    OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
  );

-- 2.2 INSERT — staff MEDICO/OWNER del tenant + superadmin, MEDICO solo puede
-- emitir a su propio nombre (doctor_id = auth.uid()), y guards de integridad
-- (paciente del tenant con role=PACIENTE — Bug #5 —, médico firmante del
-- tenant) vía EXISTS porque no hay RPC transaccional donde ponerlos.
CREATE POLICY "clinical_documents_insert" ON public.clinical_documents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      public.is_superadmin()
      OR (clinic_id = public.get_staff_clinic_id() AND public.get_my_role() = ANY (ARRAY['MEDICO','OWNER']))
    )
    AND (public.get_my_role() <> 'MEDICO' OR doctor_id = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = clinical_documents.patient_id
        AND p.clinic_id = clinical_documents.clinic_id
        AND p.role = 'PACIENTE'
    )
    AND EXISTS (
      SELECT 1 FROM public.doctors d
      WHERE d.id = clinical_documents.doctor_id
        AND d.clinic_id = clinical_documents.clinic_id
    )
  );

-- 2.3 UPDATE — SOLO el autor (doctor_id = auth.uid()), sin bypass de
-- superadmin (ver nota de cabecera). El WITH CHECK repite la misma condición
-- (no se puede "transferir" el documento a otro doctor_id en el UPDATE); el
-- resto de la inmutabilidad (qué columnas puede tocar, que no esté ya
-- anulado) la exige el trigger de abajo, no esta policy.
CREATE POLICY "clinical_documents_update" ON public.clinical_documents
  FOR UPDATE
  TO authenticated
  USING (
    doctor_id = auth.uid()
    AND clinic_id = public.get_staff_clinic_id()
  )
  WITH CHECK (
    doctor_id = auth.uid()
    AND clinic_id = public.get_staff_clinic_id()
  );

-- Sin policy DELETE (spec explícita): ningún rol puede borrar un documento
-- clínico emitido, ni siquiera superadmin por este canal.

-- ---------------------------------------------------------------------
-- 3) Inmutabilidad — trigger BEFORE UPDATE
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_clinical_document_immutability()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
BEGIN
  IF OLD.annulled_at IS NOT NULL THEN
    RAISE EXCEPTION 'clinical_documents: el documento % ya fue anulado, no admite más cambios', OLD.id;
  END IF;

  IF NEW.annulled_at IS NULL THEN
    RAISE EXCEPTION 'clinical_documents: UPDATE solo permitido para anular el documento (setear annulled_at/annulled_by)';
  END IF;

  IF NEW.id             IS DISTINCT FROM OLD.id
     OR NEW.clinic_id      IS DISTINCT FROM OLD.clinic_id
     OR NEW.patient_id     IS DISTINCT FROM OLD.patient_id
     OR NEW.doctor_id      IS DISTINCT FROM OLD.doctor_id
     OR NEW.document_type  IS DISTINCT FROM OLD.document_type
     OR NEW.form_data      IS DISTINCT FROM OLD.form_data
     OR NEW.issued_at      IS DISTINCT FROM OLD.issued_at
     OR NEW.created_at     IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'clinical_documents: el UPDATE solo puede modificar annulled_at/annulled_by';
  END IF;

  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.enforce_clinical_document_immutability() IS
  'F-HCD-DOCS.1: rechaza cualquier UPDATE sobre clinical_documents que no '
  'sea, exactamente, setear annulled_at/annulled_by una única vez sobre un '
  'documento no anulado todavía. Un error → anular y emitir de nuevo '
  '(D1/D2/D11), nunca editar in-place.';

CREATE TRIGGER trg_clinical_documents_immutability
  BEFORE UPDATE ON public.clinical_documents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_clinical_document_immutability();

-- ---------------------------------------------------------------------
-- 4) Auditoría automática — handle_audit_log(): cuerpo íntegro vigente
--    (idéntico a la versión de FLABORDERS1/20260707150000, la última
--    CREATE OR REPLACE de esta función) + 1 entrada nueva en el CASE
--    TG_TABLE_NAME. Único cambio real: el bloque de whitelist. Todo lo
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
    WHEN 'clinical_documents' THEN
      ARRAY['patient_id','doctor_id','document_type','annulled_at','annulled_by']
    ELSE
      ARRAY[]::TEXT[]
  END;

  -- Resolver campos según operación. id/clinic_id existen en las tablas
  -- auditadas — acceso directo seguro, sin relación con el guard de
  -- profiles (no son columnas exclusivas de una tabla).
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
  -- GUARD SEGURO: el acceso a NEW.role/OLD.role/OLD.clinic_id/NEW.clinic_id/
  -- OLD.deactivated_at/NEW.deactivated_at vive DENTRO de un IF cuya
  -- condición externa es ÚNICAMENTE TG_TABLE_NAME = 'profiles'. Para el
  -- resto de las tablas ese IF externo da FALSE y el bloque interno nunca
  -- se alcanza, por lo que PL/pgSQL nunca intenta resolver esos campos
  -- contra el tuple descriptor de otras tablas.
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

DROP TRIGGER IF EXISTS trg_audit_clinical_documents ON public.clinical_documents;
CREATE TRIGGER trg_audit_clinical_documents
  AFTER INSERT OR UPDATE OR DELETE ON public.clinical_documents
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

-- ---------------------------------------------------------------------
-- 5) insert_audit_log() — agrega DOCUMENT_ISSUED/DOCUMENT_ANNULLED al enum
--    de acciones permitidas + whitelist server-side de p_metadata (D8,
--    cierra la brecha #3 del audit: hoy p_metadata no tiene ningún filtro,
--    depende 100% de disciplina de código caller). Claves no listadas se
--    DESCARTAN silenciosamente — la llamada NO se rechaza (a diferencia del
--    chequeo de p_action, que sí sigue siendo fail-closed con excepción).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.insert_audit_log(
  p_clinic_id     uuid,
  p_action        text,
  p_target_table  text,
  p_target_id     uuid,
  p_metadata      jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_metadata_whitelist TEXT[] := ARRAY['patient_id', 'appointment_id', 'document_id', 'document_type'];
  v_metadata_filtered  JSONB;
BEGIN
  -- Lista actualizada de acciones permitidas vía RPC desde el cliente.
  -- Las mutaciones (INSERT/UPDATE/DELETE) las capturan los triggers,
  -- no esta función.
  IF p_action NOT IN ('VIEW', 'EXPORT', 'PRINT', 'RESTRICTION_BLOCKED', 'DOCUMENT_ISSUED', 'DOCUMENT_ANNULLED') THEN
    RAISE EXCEPTION 'Acción no permitida en insert_audit_log: %', p_action;
  END IF;

  -- D8: whitelist server-side de p_metadata — claves no listadas se
  -- descartan (fail-closed, mismo criterio que handle_audit_log), sin
  -- rechazar la llamada completa.
  SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
    INTO v_metadata_filtered
    FROM jsonb_each(COALESCE(p_metadata, '{}'::jsonb)) AS kv(key, value)
    WHERE kv.key = ANY(v_metadata_whitelist);

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (auth.uid(), p_clinic_id, p_action, p_target_table, p_target_id, v_metadata_filtered);
END;
$$;

COMMENT ON FUNCTION public.insert_audit_log(uuid, text, text, uuid, jsonb) IS
  'Inserta una fila en audit_logs desde el cliente. Acciones permitidas: '
  'VIEW, EXPORT, PRINT, RESTRICTION_BLOCKED, DOCUMENT_ISSUED, DOCUMENT_ANNULLED '
  '(F-HCD-DOCS.1, D7). p_metadata pasa por whitelist server-side (D8): solo '
  'patient_id/appointment_id/document_id/document_type sobreviven, cualquier '
  'otra clave se descarta silenciosamente — nunca texto libre/PHI. Las '
  'mutaciones de tablas auditadas (INSERT/UPDATE/DELETE) las capturan '
  'triggers automáticos. SECURITY DEFINER porque audit_logs no tiene policy '
  'INSERT para authenticated.';

COMMIT;
