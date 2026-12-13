-- Migration: 20260603120300_FMR_04_on_auth_user_created_trigger
-- Feature: F-MIGRATIONS-RECONCILE
-- Drift cubierto: trigger on_auth_user_created en auth.users (existe en remote, ausente en local)
-- Origen verdad: remote (evidencia: categorized/triggers-remote.csv, audit .1)
-- Idempotente: sí — DROP TRIGGER IF EXISTS antes del CREATE
-- Aplicación: pendiente (.4)
--
-- NOTA: la función public.handle_new_user() ya existe en ambos entornos.
-- El audit .1 confirmó que "functions" no tiene drift (18 funciones en local = 18 en remote).
-- Esta migración solo formaliza el trigger que dispara la función al registrar un usuario.

BEGIN;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

COMMIT;
