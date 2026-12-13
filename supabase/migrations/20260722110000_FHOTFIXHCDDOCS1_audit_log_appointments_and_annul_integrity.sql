-- =====================================================================
-- HOTFIX-HCD-DOCS-1 — remediación de docs/audits/AUDIT-HCD-DOCS-1.md
-- (hallazgos #1 y #2, ambos ALTO). El hallazgo #3 (denylist de Sentry) se
-- corrige en src/lib/sentry.js + supabase/functions/_shared/scrub.ts,
-- fuera de esta migración (no toca DB).
-- =====================================================================
--
-- Hallazgo #1 [ALTO]: la migración 20260722100000_FHCDDOCS1 pisó
-- handle_audit_log() reproduciendo el cuerpo de FLABORDERS1
-- (20260707150000), una versión ANTERIOR a la vigente en ese momento
-- (20260715162638_floc1_locations_schema_rls_rpc.sql), perdiendo
-- silenciosamente 'duration_minutes'/'location_id' del whitelist de
-- 'appointments' (F-LOCATIONS D12) para todo INSERT/UPDATE/DELETE sobre
-- appointments desde el deploy de F-HCD-DOCS.1 (activo en producción según
-- el enunciado de este hotfix).
--
-- Verificación exigida por el enunciado antes de escribir esta migración
-- (diff real, no de memoria): se comparó el cuerpo completo de
-- handle_audit_log() entre 20260715162638_floc1 (la CREATE OR REPLACE
-- vigente inmediatamente antes de FHCDDOCS1) y 20260722100000_FHCDDOCS1
-- (`awk` extrayendo cada CREATE OR REPLACE FUNCTION...$function$; + `diff -u`).
-- Resultado: la ÚNICA diferencia funcional es la rama 'appointments' del
-- CASE (le faltan 'duration_minutes','location_id' en FHCDDOCS1) más la
-- rama 'clinical_documents' nueva que agrega FHCDDOCS1 (esperada, no es
-- regresión — es la extensión propia de esa tarjeta). Las ramas
-- 'consultations', 'profiles', 'nutrition_measurements',
-- 'studies_and_results', 'lab_orders', 'lab_order_items' y el ELSE son
-- idénticas byte a byte entre ambas migraciones; el resto del diff son 2
-- bloques de comentarios reformulados (sin cambio de código, ver líneas
-- "Resolver campos según operación" y "GUARD SEGURO" — pasan de mencionar
-- "3 tablas"/"AS-IS §1.b"/"BAJO-1" a redacciones genéricas, texto
-- únicamente). Ninguna otra diferencia encontrada — no aplica el STOP del
-- enunciado ("si aparece CUALQUIER otra diferencia además de la rama
-- appointments").
--
-- Fix: CREATE OR REPLACE reproduciendo el cuerpo íntegro vigente de
-- 20260722100000_FHCDDOCS1 (incluida la rama 'clinical_documents', que se
-- preserva sin cambios) con UN solo cambio real: la rama 'appointments'
-- del CASE vuelve a sumar 'duration_minutes','location_id'. Ninguna otra
-- rama del CASE se toca.
--
-- ---------------------------------------------------------------------
--
-- Hallazgo #2 [ALTO]: ni la policy UPDATE ni el trigger
-- enforce_clinical_document_immutability() verificaban el CONTENIDO de
-- NEW.annulled_by/NEW.annulled_at contra auth.uid()/now() — un
-- MEDICO/OWNER autor legítimo (pasa la policy UPDATE, doctor_id =
-- auth.uid()) podía, en un UPDATE construido a mano contra la API,
-- atribuir la anulación a cualquier profiles.id válido y a cualquier
-- timestamp arbitrario. No explotable desde la UI actual (Documentos.jsx
-- siempre manda el doctorId de sesión), pero rompe la garantía de diseño
-- D11 ("a cargo del propio autor") frente a un caller que use la API
-- directamente — y annulled_by/annulled_at sobreviven la whitelist de
-- handle_audit_log() para clinical_documents, así que un valor forjado
-- queda grabado como "verdad" en audit_logs (Ley 26.529).
--
-- Fix: enforce_clinical_document_immutability() ahora fuerza
-- NEW.annulled_by := auth.uid() y NEW.annulled_at := now() cuando
-- auth.uid() IS NOT NULL (camino normal: app/PostgREST autenticado),
-- descartando cualquier valor que haya mandado el cliente para esos 2
-- campos. Caso auth.uid() NULL (contexto no-authenticated, ej. SQL directo
-- como postgres — exactamente el patrón del bloque 4 de SMOKE.md, que
-- anula "por SQL, fuera de la RLS, como postgres bypassa RLS igual"): no
-- hay identidad de servidor que forzar, así que se conserva el
-- NEW.annulled_by que trajo el UPDATE tal cual (permite esa operatoria
-- administrativa por SQL, deliberado, no un descuido).
--
-- CHECK del par (clinical_documents_annulment_pair_check: (annulled_at IS
-- NULL) = (annulled_by IS NULL)) no se ve comprometido por este cambio:
-- en el camino autenticado el trigger fuerza AMBOS campos juntos (nunca
-- uno sin el otro); en el camino no-autenticado el trigger no toca
-- ninguno de los dos, así que el par lo sigue garantizando el caller,
-- exactamente igual que hoy. Todos los chequeos existentes del trigger
-- quedan intactos y en su misma posición relativa (re-anulación bloqueada
-- por OLD.annulled_at IS NOT NULL; "debe ser un intento de anular" por
-- NEW.annulled_at IS NULL; columnas de contenido inmutables comparadas
-- IS DISTINCT FROM) — el único agregado es el bloque de forzado, insertado
-- DESPUÉS del chequeo "debe ser un intento de anular" (para no alterar su
-- condición ni su mensaje) y ANTES del chequeo de columnas inmutables (que
-- no referencia annulled_at/annulled_by, así que el orden relativo a ese
-- chequeo es indistinto). src/lib/clinicalDocuments.js sigue mandando un
-- annulled_at no-nulo como señal mínima para pasar ese chequeo — el valor
-- que mande no importa, el trigger lo pisa con now() en el camino
-- autenticado.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) handle_audit_log() — restaura 'duration_minutes','location_id' en la
--    rama 'appointments'. Único cambio real vs. la versión vigente
--    (20260722100000_FHCDDOCS1); todo lo demás —incluida la rama
--    'clinical_documents'— es texto idéntico.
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

-- ---------------------------------------------------------------------
-- 2) enforce_clinical_document_immutability() — fuerza server-side
--    annulled_by/annulled_at cuando hay identidad autenticada (auth.uid()
--    IS NOT NULL); en su ausencia (SQL directo, ej. postgres) conserva el
--    NEW.annulled_by provisto por el caller. Todos los chequeos existentes
--    (re-anulación, "debe ser un intento de anular", columnas inmutables)
--    quedan intactos y en el mismo orden relativo.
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

  -- HOTFIX-HCD-DOCS-1 (AUDIT-HCD-DOCS-1 #2): nunca confiar en los valores
  -- del cliente para "quién"/"cuándo" anuló. Con auth.uid() no nulo (app/
  -- PostgREST autenticado) se pisan ambos campos con la identidad y el
  -- reloj del servidor, descartando lo que haya mandado el cliente. Con
  -- auth.uid() nulo (SQL directo como postgres, ej. bloque 4 de SMOKE.md)
  -- no hay identidad de servidor que forzar: se conserva el NEW.annulled_by
  -- que trajo el UPDATE (operatoria administrativa por SQL, deliberado).
  -- El CHECK de tabla clinical_documents_annulment_pair_check sigue
  -- exigiendo, en este segundo camino, que quien haga el UPDATE mande un
  -- annulled_by no-nulo junto con annulled_at (si no, el UPDATE falla ahí,
  -- no acá).
  IF auth.uid() IS NOT NULL THEN
    NEW.annulled_by := auth.uid();
    NEW.annulled_at := now();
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
  'F-HCD-DOCS.1 + HOTFIX-HCD-DOCS-1: rechaza cualquier UPDATE sobre '
  'clinical_documents que no sea, exactamente, setear annulled_at/'
  'annulled_by una única vez sobre un documento no anulado todavía. Con '
  'auth.uid() IS NOT NULL fuerza NEW.annulled_by := auth.uid() y '
  'NEW.annulled_at := now() (descarta valores del cliente, cierra '
  'AUDIT-HCD-DOCS-1 #2); con auth.uid() IS NULL (SQL directo) conserva el '
  'annulled_by provisto por el caller. Un error → anular y emitir de nuevo '
  '(D1/D2/D11), nunca editar in-place.';

COMMIT;
