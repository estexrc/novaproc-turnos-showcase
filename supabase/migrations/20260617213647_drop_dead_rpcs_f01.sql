-- F-RPC-CLEANUP.2 — DROP de RPCs muertas confirmadas DROP-seguras por el AS-IS 2026-06-17.
-- Origen: F-RPC-CLEANUP. Las funciones create_staff_member(jsonb, jsonb) y
-- create_doctor_record(jsonb, jsonb) (F01.4) ya no tienen callers en el frontend
-- ni en Edge Functions según el audit AS-IS 2026-06-17.
-- NO se toca create_patient: sigue activa y es el único punto de entrada para crear pacientes.
-- Idempotente (IF EXISTS) y transaccional (BEGIN/COMMIT).

BEGIN;
DROP FUNCTION IF EXISTS public.create_staff_member(jsonb, jsonb);
DROP FUNCTION IF EXISTS public.create_doctor_record(jsonb, jsonb);
COMMIT;
