-- ============================================================
-- NovaProc — Audit Log Infrastructure (Fase 1)
-- Ejecutar en: Supabase > SQL Editor > New query
-- ORDEN: ejecutar TODO el script de una sola vez
-- ============================================================


-- ============================================================
-- 1. TABLA audit_logs
-- ============================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id       UUID        REFERENCES public.profiles(id) ON DELETE SET NULL,
  clinic_id     UUID        REFERENCES public.clinics(id)  ON DELETE SET NULL,
  action        TEXT        NOT NULL,   -- 'INSERT' | 'UPDATE' | 'DELETE' | 'VIEW'
  target_table  TEXT        NOT NULL,
  target_id     UUID,
  metadata      JSONB       DEFAULT '{}'::jsonb
);

-- Índices para consultas de auditoría eficientes
CREATE INDEX IF NOT EXISTS idx_audit_logs_clinic_id    ON public.audit_logs (clinic_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id      ON public.audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_table ON public.audit_logs (target_table);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at   ON public.audit_logs (created_at DESC);


-- ============================================================
-- 2. RLS — Inmutabilidad garantizada por política
-- ============================================================
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- SELECT: solo ADMIN de la misma clínica
CREATE POLICY "audit_logs_select_admin"
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (
    clinic_id = (SELECT clinic_id FROM public.profiles WHERE id = auth.uid() LIMIT 1)
    AND
    (SELECT role FROM public.profiles WHERE id = auth.uid() LIMIT 1) = 'ADMIN'
  );

-- UPDATE: prohibido para TODOS (logs inmutables)
CREATE POLICY "audit_logs_no_update"
  ON public.audit_logs
  FOR UPDATE
  TO authenticated
  USING (false);

-- DELETE: prohibido para TODOS (logs inmutables)
CREATE POLICY "audit_logs_no_delete"
  ON public.audit_logs
  FOR DELETE
  TO authenticated
  USING (false);

-- Nota: INSERT se maneja exclusivamente via SECURITY DEFINER
-- (trigger function + RPC insert_audit_log), no desde el cliente.


-- ============================================================
-- 3. FUNCIÓN del Trigger
--    SECURITY DEFINER: bypassea RLS para poder insertar en audit_logs
--    auth.uid() captura el usuario de la sesión activa en el contexto
-- ============================================================
CREATE OR REPLACE FUNCTION public.handle_audit_log()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

  -- Filtro para tabla profiles: auditar SOLO cambios en pacientes
  IF (TG_TABLE_NAME = 'profiles') THEN
    IF (TG_OP = 'DELETE' AND OLD.role != 'PACIENTE') THEN RETURN OLD; END IF;
    IF (TG_OP != 'DELETE' AND NEW.role != 'PACIENTE')  THEN RETURN NEW; END IF;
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
  -- El error de auditoría NUNCA debe bloquear la operación principal
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;


-- ============================================================
-- 4. TRIGGERS en las tablas objetivo
--    CREATE OR REPLACE requiere Postgres 14+ (disponible en Supabase)
-- ============================================================

-- profiles → pacientes
DROP TRIGGER IF EXISTS trg_audit_profiles ON public.profiles;
CREATE TRIGGER trg_audit_profiles
  AFTER INSERT OR UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

-- appointments
DROP TRIGGER IF EXISTS trg_audit_appointments ON public.appointments;
CREATE TRIGGER trg_audit_appointments
  AFTER INSERT OR UPDATE OR DELETE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();

-- consultations (= medical_histories en este schema)
DROP TRIGGER IF EXISTS trg_audit_consultations ON public.consultations;
CREATE TRIGGER trg_audit_consultations
  AFTER INSERT OR UPDATE OR DELETE ON public.consultations
  FOR EACH ROW EXECUTE FUNCTION public.handle_audit_log();


-- ============================================================
-- 5. RPC para logs manuales desde el cliente (acciones VIEW)
--    SECURITY DEFINER para bypassar la ausencia de policy INSERT
-- ============================================================
CREATE OR REPLACE FUNCTION public.insert_audit_log(
  p_clinic_id    UUID,
  p_action       TEXT,
  p_target_table TEXT,
  p_target_id    UUID,
  p_metadata     JSONB DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Solo permitir acciones de lectura desde el cliente
  -- Las escrituras (INSERT/UPDATE/DELETE) las manejan los triggers automáticamente
  IF p_action NOT IN ('VIEW', 'EXPORT', 'PRINT') THEN
    RAISE EXCEPTION 'RPC insert_audit_log: acción no permitida desde el cliente: %', p_action;
  END IF;

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (auth.uid(), p_clinic_id, p_action, p_target_table, p_target_id, p_metadata);
END;
$$;

-- ============================================================
-- FIN DEL SCRIPT
-- Verificación rápida post-ejecución:
--   SELECT * FROM public.audit_logs LIMIT 5;
-- ============================================================
