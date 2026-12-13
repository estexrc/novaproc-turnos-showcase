-- Migración F01.3c — Agregar filtro role = 'PACIENTE' al UPDATE de verificar_identidad_paciente
-- Fecha: 2026-05-22
-- Fix Bug #5: defensa de DB contra colisión de DNI entre admin y paciente.
-- El frontend (VerificationGate) ya filtra por role, pero la RPC tiene SECURITY DEFINER
-- y bypassa RLS, así que necesita su propia defensa.
-- Cambio mínimo: agregar AND role = 'PACIENTE' al WHERE del UPDATE.

-- ─────────────────────────────────────────────────────────────────────────────
-- GUARDS PRE
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_body TEXT;
BEGIN
  -- Guard 1: la función debe existir
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'verificar_identidad_paciente') THEN
    RAISE EXCEPTION 'F01.3c PRE-GUARD: función verificar_identidad_paciente no existe en pg_proc';
  END IF;

  SELECT pg_get_functiondef(oid) INTO v_body
  FROM pg_proc
  WHERE proname = 'verificar_identidad_paciente';

  -- Guard 2: el filtro role = 'PACIENTE' NO debe existir todavía (migración ya aplicada)
  IF position('role = ''PACIENTE''' IN v_body) > 0 THEN
    RAISE EXCEPTION 'F01.3c PRE-GUARD: el body ya contiene role = ''PACIENTE''. Migración ya aplicada o estado inesperado — abortar.';
  END IF;

  -- Guard 3: el body debe contener dni y email (confirma que no fue refactorizada por otra migración)
  IF position('dni' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.3c PRE-GUARD: el body no contiene ''dni''. La función fue modificada externamente — abortar.';
  END IF;
  IF position('email' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.3c PRE-GUARD: el body no contiene ''email''. La función fue modificada externamente — abortar.';
  END IF;
END $$;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- CREATE OR REPLACE FUNCTION
-- Base: body actual copiado textualmente. Único cambio: AND role = 'PACIENTE' en el WHERE.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.verificar_identidad_paciente(p_dni text)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
    v_email TEXT := (auth.jwt()->>'email');
    v_user_id UUID := auth.uid();
    v_updated_count INT;
BEGIN
    -- 1. Validar que el usuario de Auth no tenga ya un perfil vinculado
    IF EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_user_id) THEN
        RETURN jsonb_build_object(
            'success', false,
            'message', 'Ya tienes un perfil vinculado a tu cuenta.'
        );
    END IF;

    -- 2. Buscar perfil huérfano (sin user_id) que coincida en Email y DNI exactos
    -- Nota: Eliminamos puntos/guiones del DNI enviado para mayor flexibilidad si fuera necesario,
    -- pero aquí seguiremos la coincidencia exacta por seguridad según directiva.
    -- F01.3c: AND role = 'PACIENTE' agregado para fix Bug #5 (colisión DNI admin/paciente).
    UPDATE public.profiles
    SET
        user_id = v_user_id,
        updated_at = now()
    WHERE email = v_email
      AND dni = p_dni
      AND user_id IS NULL
      AND role = 'PACIENTE';

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    IF v_updated_count > 0 THEN
        RETURN jsonb_build_object(
            'success', true,
            'message', 'Identidad verificada exitosamente. Tu cuenta ha sido vinculada.'
        );
    ELSE
        -- Mensaje genérico para evitar enumeración de datos por seguridad
        RETURN jsonb_build_object(
            'success', false,
            'message', 'Los datos ingresados no coinciden con nuestros registros.'
        );
    END IF;
END;
$function$;

COMMENT ON FUNCTION public.verificar_identidad_paciente(TEXT) IS 'F01.3c (2026-05-22): agregado filtro role = PACIENTE en UPDATE para fix Bug #5 (colisión DNI admin/paciente). Defensa de DB ante RLS bypass por SECURITY DEFINER.';

-- ─────────────────────────────────────────────────────────────────────────────
-- GUARDS POST
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_body TEXT;
BEGIN
  SELECT pg_get_functiondef(oid) INTO v_body
  FROM pg_proc
  WHERE proname = 'verificar_identidad_paciente';

  -- Guard 1: el filtro role = 'PACIENTE' debe estar presente
  IF position('role = ''PACIENTE''' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.3c POST-GUARD: el body no contiene role = ''PACIENTE'' después de la migración. Algo falló.';
  END IF;

  -- Guard 2: dni y email siguen presentes (no se eliminó nada por accidente)
  IF position('dni' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.3c POST-GUARD: el body no contiene ''dni'' después de la migración. Regresión detectada.';
  END IF;
  IF position('email' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.3c POST-GUARD: el body no contiene ''email'' después de la migración. Regresión detectada.';
  END IF;

  -- Guard 3: la función sigue siendo SECURITY DEFINER
  IF position('SECURITY DEFINER' IN v_body) = 0 THEN
    RAISE EXCEPTION 'F01.3c POST-GUARD: la función perdió SECURITY DEFINER. Regresión detectada.';
  END IF;
END $$;

COMMIT;
