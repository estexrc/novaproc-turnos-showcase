-- =====================================================================
-- F05.1 — Enriquecimiento de `clinics`: contrato + branding (cimiento del
--          panel SuperAdmin, F05).
-- =====================================================================
-- Agrega a `clinics` las columnas de contrato (plan, cuotas, tipo, ventana
-- de reserva) y de branding (logo, color, remitente). Son columnas SA-only:
-- la escritura de `clinics` está gobernada por RLS y SOLO la habilita
-- `is_superadmin()` (policy "Superadmin todo clinicas" FOR ALL). Los roles de
-- tenant (ADMIN/OWNER/RECEPCIONISTA/PACIENTE) tienen únicamente SELECT
-- ("Usuarios ven su propia clinica", redefinida en FRLS_01 con
-- id = get_staff_clinic_id()). Por eso estas columnas NO abren un vector de
-- escalada de privilegio: un write de tenant ya está bloqueado a nivel fila.
-- Verificado en Fase 1 de esta tarjeta (no existe policy UPDATE/ALL de tenant
-- sobre `clinics`).
--
-- EXPAND-ONLY (no destructivo):
--   * Solo ADD COLUMN (idempotente, IF NOT EXISTS). Sin DROP, sin ALTER de
--     columnas existentes.
--   * Ningún NOT NULL sobre columnas nuevas → las filas existentes quedan en
--     NULL (o en el DEFAULT de `plan`). name/active/max_receptionistas y demás
--     columnas previas permanecen intactas.
--   * text + CHECK (no ENUM nativo) para clinic_type/plan: la lista de valores
--     se extiende con una migración futura (DROP/ADD del CHECK con nombre),
--     sin ALTER TYPE.
--
-- COLUMNAS DORMIDAS: varias columnas son cascarón inerte en F05.1 — el código
-- que las consume llega en una feature posterior. Se documentan con COMMENT
-- para no confundir un campo dormido con uno vivo (ver más abajo).
-- =====================================================================

BEGIN;

ALTER TABLE public.clinics
  -- Contrato
  ADD COLUMN IF NOT EXISTS clinic_type text
    CONSTRAINT clinics_clinic_type_check
    CHECK (clinic_type IN ('GENERAL', 'NUTRICION', 'ODONTOLOGIA')),
  ADD COLUMN IF NOT EXISTS plan text DEFAULT 'TRIAL'
    CONSTRAINT clinics_plan_check
    CHECK (plan IN ('TRIAL', 'BASICO', 'PRO')),
  ADD COLUMN IF NOT EXISTS max_doctors integer
    CONSTRAINT clinics_max_doctors_check CHECK (max_doctors >= 0),
  ADD COLUMN IF NOT EXISTS max_staff integer
    CONSTRAINT clinics_max_staff_check CHECK (max_staff >= 0),
  ADD COLUMN IF NOT EXISTS max_patients integer
    CONSTRAINT clinics_max_patients_check CHECK (max_patients >= 0),
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz,
  -- Branding
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS brand_color text,
  ADD COLUMN IF NOT EXISTS sender_email text,
  -- Ventana de reserva / política de cancelación
  ADD COLUMN IF NOT EXISTS reservation_min_hours integer
    CONSTRAINT clinics_reservation_min_hours_check CHECK (reservation_min_hours >= 0),
  ADD COLUMN IF NOT EXISTS reservation_max_days integer
    CONSTRAINT clinics_reservation_max_days_check CHECK (reservation_max_days >= 0),
  ADD COLUMN IF NOT EXISTS cancellation_policy text;

-- ---------------------------------------------------------------------
-- COMMENT en las columnas dormidas (consumidor llega en feature posterior).
-- ---------------------------------------------------------------------
COMMENT ON COLUMN public.clinics.clinic_type IS
  'Tipo de clínica (GENERAL/NUTRICION/ODONTOLOGIA). Cascarón F05.1: lo edita '
  'el panel SuperAdmin y lo consume la personalización por especialidad en una '
  'feature posterior. Lista extensible vía migración (DROP/ADD del CHECK).';

COMMENT ON COLUMN public.clinics.max_doctors IS
  'Cuota de médicos del plan. Cascarón F05.1: la validación de cuota llega con '
  'la feature de límites por plan. Hoy no enforza nada.';

COMMENT ON COLUMN public.clinics.max_staff IS
  'Cuota de staff del plan. Cascarón F05.1: la validación de cuota llega con la '
  'feature de límites por plan. Hoy no enforza nada (max_receptionistas sigue '
  'siendo la cuota viva de recepcionistas).';

COMMENT ON COLUMN public.clinics.max_patients IS
  'Cuota de pacientes del plan. Cascarón F05.1: la validación de cuota llega '
  'con la feature de límites por plan. Hoy no enforza nada.';

COMMENT ON COLUMN public.clinics.logo_url IS
  'URL del logo de la clínica para branding. Cascarón F05.1: lo edita el panel '
  'SuperAdmin y lo consume la UI con marca propia en una feature posterior.';

COMMENT ON COLUMN public.clinics.brand_color IS
  'Color de marca de la clínica. Cascarón F05.1: lo edita el panel SuperAdmin y '
  'lo consume el theming de la UI en una feature posterior.';

COMMENT ON COLUMN public.clinics.sender_email IS
  'Email remitente para notificaciones de la clínica. Cascarón F05.1: el envío '
  'con remitente por clínica llega con la feature de emails branded.';

COMMENT ON COLUMN public.clinics.reservation_min_hours IS
  'Antelación mínima (horas) para reservar un turno. Cascarón F05.1: lo edita el '
  'panel SuperAdmin y lo consume la validación del wizard de turnos en una '
  'feature posterior.';

COMMENT ON COLUMN public.clinics.reservation_max_days IS
  'Ventana máxima (días) para reservar un turno a futuro. Cascarón F05.1: lo '
  'edita el panel SuperAdmin y lo consume la validación del wizard de turnos en '
  'una feature posterior.';

COMMENT ON COLUMN public.clinics.cancellation_policy IS
  'Política de cancelación de turnos (texto libre). Cascarón F05.1: lo edita el '
  'panel SuperAdmin y lo consume la UI de cancelación en una feature posterior.';

COMMIT;
