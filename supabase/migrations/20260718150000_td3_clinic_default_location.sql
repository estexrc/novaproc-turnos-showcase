-- =====================================================================
-- TD-BATCH-1 / TD.3 — T-CLINIC-DEFAULT-LOCATION: lugar default automático
-- al crear una clínica.
-- =====================================================================
-- Insumo: docs/audits/AUDIT-TD-BATCH-1-as-is.md §1. Único punto de alta de
--   clínica en todo el repo: SuperAdmin.jsx:338 (`handleCreateClinic`),
--   insert directo de cliente, sin RPC ni trigger intermedio. Los backfills
--   de F-LOCATIONS (20260715162638_floc1..., 20260716160337_floc4b...) son
--   migraciones de una sola corrida: toda clínica dada de alta después de
--   ese `db push` queda sin ninguna `location` — no solo sin `is_default`.
--
-- Decisión D1 del Arquitecto (2026-07-18, docs/features/active/TD-BATCH-1.md):
--   trigger `AFTER INSERT ON clinics` + backfill idempotente en la misma
--   migración. Cubre el único punto de alta vigente y cualquier alta futura
--   que no pase por SuperAdmin.jsx (self-service signup, script de soporte,
--   inserción manual) — invariante a nivel DB, no de aplicación
--   (AUDIT-TD-BATCH-1-as-is.md §1.3).
--
-- Shape: replica el backfill de FLOC.1 (clinic_id/name/address desde
--   clinics, NULLs de `address` preservados tal cual — clinics.address es
--   nullable) + is_default=true directo en el insert (a diferencia del
--   backfill de FLOC.1, que dejaba is_default en su DEFAULT y lo marcaba
--   aparte en FLOC.4b) — no hay razón para diferir la marca: esta clínica
--   nace sin ninguna otra location con la que competir por el índice único
--   parcial `locations_one_default_per_clinic`.
--
-- SET search_path = '' (no `= public`, pese a la redacción de la tarjeta):
--   sigue la convención de TODAS las funciones SECURITY DEFINER del repo
--   (handle_audit_log, enqueue_appointment_notification, etc. — 20260520161312
--   fijó esto explícitamente para toda la superficie SECURITY DEFINER) con
--   referencias `public.` calificadas; `= public` dejaría el search_path
--   mutable por el caller, exactamente el vector que ese hardening cerró.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Función trigger: crea el lugar default de la clínica recién insertada.
--    SECURITY DEFINER: el INSERT en `locations` debe saltar RLS (no hay
--    policy de INSERT para el rol que dio de alta la clínica salvo
--    superadmin). No toma input del usuario — deriva todo de NEW —, mismo
--    patrón sin decisión de autorización explotable que handle_audit_log /
--    enqueue_appointment_notification.
--
--    Guard defensivo: si la clínica ya tiene alguna location ACTIVA (no
--    debería ocurrir en un AFTER INSERT sobre un id nuevo, pero cubre
--    reinserciones/upsert con id reciclado), no duplica.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_default_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.locations
    WHERE clinic_id = NEW.id AND is_active = true
  ) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.locations (clinic_id, name, address, is_default)
  VALUES (NEW.id, NEW.name, NEW.address, true);

  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.create_default_location() IS
  'TD-BATCH-1/TD.3 (D1): crea el lugar default (is_default=true) de toda '
  'clínica nueva, shape calcado del backfill FLOC.1 (clinic_id/name/address '
  'desde NEW). Guard: no duplica si la clínica ya tiene una location activa. '
  'SECURITY DEFINER para saltar RLS. Solo invocada por trigger.';

REVOKE EXECUTE ON FUNCTION public.create_default_location() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2) Trigger AFTER INSERT ON clinics.
-- ---------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_create_default_location ON public.clinics;
CREATE TRIGGER trg_create_default_location
  AFTER INSERT ON public.clinics
  FOR EACH ROW
  EXECUTE FUNCTION public.create_default_location();

-- ---------------------------------------------------------------------
-- 3) Backfill idempotente: toda clínica EXISTENTE sin ninguna location
--    ACTIVA (no solo sin default) recibe su lugar default, mismo shape.
--    Re-ejecutable sin duplicar (WHERE NOT EXISTS ... is_active = true,
--    mismo criterio que el guard del trigger). No toca clínicas que ya
--    tengan locations activas sin ninguna marcada default — ese caso queda
--    fuera de alcance de TD.3 (AUDIT-TD-BATCH-1-as-is.md §1.3, resolución
--    manual por ADMIN/OWNER vía set_default_location, FLOC.4b).
-- ---------------------------------------------------------------------
INSERT INTO public.locations (clinic_id, name, address, is_default)
SELECT c.id, c.name, c.address, true
FROM public.clinics c
WHERE NOT EXISTS (
  SELECT 1 FROM public.locations l
  WHERE l.clinic_id = c.id AND l.is_active = true
);

-- ── Post-guards (estilo del repo) ─────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'create_default_location'
      AND p.prosecdef = true  -- true = SECURITY DEFINER
  ) THEN
    RAISE EXCEPTION 'TD.3: create_default_location() ausente o no es SECURITY DEFINER';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'clinics'
      AND t.tgname = 'trg_create_default_location'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'TD.3: falta el trigger trg_create_default_location en public.clinics';
  END IF;

  IF has_function_privilege('anon', 'public.create_default_location()', 'EXECUTE') THEN
    RAISE EXCEPTION 'TD.3: anon NO debería tener EXECUTE sobre create_default_location';
  END IF;

  IF has_function_privilege('authenticated', 'public.create_default_location()', 'EXECUTE') THEN
    RAISE EXCEPTION 'TD.3: authenticated NO debería tener EXECUTE sobre create_default_location';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE NOT EXISTS (
      SELECT 1 FROM public.locations l
      WHERE l.clinic_id = c.id AND l.is_active = true
    )
  ) THEN
    RAISE EXCEPTION 'TD.3: el backfill dejó al menos una clínica sin ninguna location activa';
  END IF;
END;
$$;

COMMIT;
