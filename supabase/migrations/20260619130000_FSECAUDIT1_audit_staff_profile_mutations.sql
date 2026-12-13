-- =====================================================================
-- F-SEC-AUDIT.1 / BAJO-1 — auditar mutaciones de perfiles staff/OWNER
-- =====================================================================
-- handle_audit_log() (SECURITY DEFINER) saltaba TODA fila no-PACIENTE en
-- `profiles`, dejando sin auditar las mutaciones de staff/OWNER. Además el
-- EXCEPTION WHEN OTHERS tragaba los fallos de auditoría en silencio.
--
-- Cambios (SOLO estos dos; el resto del cuerpo y atributos se preservan):
--   (a) Filtro de `profiles`: en vez de saltar todo no-PACIENTE, se salta
--       ÚNICAMENTE el UPDATE de fila no-PACIENTE sin cambio sensible
--       (role / clinic_id / deactivated_at). Así:
--         - PACIENTE: se audita en cualquier op (igual que antes).
--         - no-PACIENTE INSERT/DELETE: se audita siempre.
--         - no-PACIENTE UPDATE con cambio sensible: se audita.
--         - no-PACIENTE UPDATE sin cambio sensible: se salta.
--   (b) EXCEPTION: RAISE WARNING para que el fallo sea visible en logs,
--       manteniendo el no-bloqueo (mismo RETURN que hoy).
--
-- Atributos preservados: LANGUAGE plpgsql, SECURITY DEFINER,
-- SET search_path TO ''. NO se tocan triggers ni appointments/consultations.
-- Solo aplica a `profiles`; otras tablas caen al logging existente sin filtro.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.handle_audit_log()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
  v_target_id   UUID;
  v_clinic_id   UUID;
  v_metadata    JSONB := '{}'::jsonb;
BEGIN
  -- Resolver campos según operación
  IF (TG_OP = 'DELETE') THEN
    v_target_id := OLD.id;
    v_clinic_id := OLD.clinic_id;
    v_metadata  := jsonb_build_object('before', row_to_json(OLD));
  ELSIF (TG_OP = 'INSERT') THEN
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;
    v_metadata  := jsonb_build_object('after', row_to_json(NEW));
  ELSE -- UPDATE
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;
    v_metadata  := jsonb_build_object('before', row_to_json(OLD), 'after', row_to_json(NEW));
  END IF;

  -- Filtro para tabla profiles: saltar SOLO el UPDATE de fila no-PACIENTE
  -- sin cambio sensible (role / clinic_id / deactivated_at). El resto cae al
  -- logging existente: PACIENTE en cualquier op; no-PACIENTE INSERT/DELETE;
  -- no-PACIENTE UPDATE con cambio sensible.
  IF (TG_TABLE_NAME = 'profiles'
      AND TG_OP = 'UPDATE'
      AND NEW.role <> 'PACIENTE'
      AND OLD.role           IS NOT DISTINCT FROM NEW.role
      AND OLD.clinic_id      IS NOT DISTINCT FROM NEW.clinic_id
      AND OLD.deactivated_at IS NOT DISTINCT FROM NEW.deactivated_at)
  THEN
    RETURN NEW;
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
  -- El error de auditoría NUNCA debe bloquear la operación principal,
  -- pero ahora queda visible en logs (antes se tragaba en silencio).
  RAISE WARNING 'handle_audit_log: fallo auditando % en % — %', TG_OP, TG_TABLE_NAME, SQLERRM;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
