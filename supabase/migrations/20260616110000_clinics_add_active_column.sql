-- F-SIGNUP-LIFECYCLE · SL.2 (addendum) — clinics.active
-- ============================================================================
-- Cimiento de schema para la activación/desactivación de clínicas (que llega
-- en la transformación del portal superadmin). Lo consume YA la RPC de
-- auto-registro registrar_paciente_autoservicio (invariante 2: clínica existe
-- Y está activa).
--
-- Aditiva, no destructiva: las clínicas existentes quedan en `true` (DEFAULT),
-- así que el flujo actual no cambia. Idempotente (ADD COLUMN IF NOT EXISTS),
-- BEGIN/COMMIT.
--
-- Timestamp 20260616110000 elegido ANTES de 20260616120000 (RPC) a propósito:
-- en `db reset` la columna debe existir antes de que se cree el RPC que la lee.
--
-- SCOPE: SOLO la columna. NO se agrega índice, toggle, UI ni lógica de baja
-- (eso es del portal superadmin, no de esta tarjeta).
-- ============================================================================

BEGIN;

ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.clinics.active IS
  'Si false, la clínica está desactivada: no admite auto-registro de pacientes '
  '(registrar_paciente_autoservicio la rechaza con clinica_invalida). La gestión '
  'de activación/desactivación llega con el portal superadmin. Default true.';

COMMIT;
