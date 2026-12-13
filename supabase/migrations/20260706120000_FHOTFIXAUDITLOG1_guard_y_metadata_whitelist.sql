-- =====================================================================
-- F-HOTFIX-AUDIT-LOG.1 — guard seguro por tabla + metadata por whitelist
-- =====================================================================
-- AS-IS: docs/audits/F-HOTFIX-AUDIT-LOG-as-is.md
--
-- Causa raíz (AS-IS §1.b): BAJO-1 (mig 20260619130000) aplanó el chequeo de
-- profiles en UN SOLO IF compuesto que referencia NEW.role/OLD.role/
-- OLD.deactivated_at sin condicionar antes por TG_TABLE_NAME. Esa sentencia
-- se alcanza SIEMPRE (no solo para profiles), y PL/pgSQL debe resolver esos
-- campos contra el tuple descriptor real de la fila que disparó el trigger
-- -> falla con "record ... has no field ..." en appointments/consultations,
-- capturada por el EXCEPTION WHEN OTHERS -> 0 filas en audit_logs para esas
-- 2 tablas (mutaciones de turnos/consultas sin auditar, compliance L26.529).
--
-- Cambios (SOLO estos dos; el resto del cuerpo y atributos se preservan):
--   (a) GUARD SEGURO: el chequeo de role/clinic_id/deactivated_at vuelve a
--       vivir DENTRO de un IF anidado cuya condición externa es únicamente
--       TG_TABLE_NAME = 'profiles' (mismo patrón que el baseline pre-F01,
--       probado inofensivo en AS-IS §1.a). Semántica interna IDÉNTICA a
--       BAJO-1: PACIENTE siempre; staff/OWNER INSERT/DELETE siempre;
--       staff/OWNER UPDATE solo si cambia role/clinic_id/deactivated_at.
--   (b) METADATA POR WHITELIST (D1): reemplaza row_to_json(OLD/NEW) —que
--       volcaba la fila completa— por un filtro table-agnostic de
--       to_jsonb(OLD/NEW) contra una lista blanca de columnas por tabla
--       (jsonb_each + jsonb_object_agg, sin acceso directo a campos). En
--       UPDATE se agrega changed_columns: nombres de columnas cuyo valor
--       cambió (comparación OLD vs NEW completa, sin exponer valores).
--       D2: profiles entra en el whitelist (antes exponía dni/address/
--       birth_date/etc. vía row_to_json). D3: filas históricas de
--       audit_logs no se tocan (inmutables, no hay backfill).
--
-- Fuera de alcance (deliberado): TD-#42 (EXCEPTION WHEN OTHERS + RAISE
-- WARNING) queda BYTE-IDÉNTICO — no se toca. Tampoco se tocan triggers,
-- RLS, insert_audit_log() ni columnas (sin ALTER TABLE).
-- =====================================================================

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
