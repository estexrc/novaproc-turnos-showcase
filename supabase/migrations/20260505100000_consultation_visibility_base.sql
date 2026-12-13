-- ============================================================================
-- Migración: Restricción de visibilidad en consultas (base)
-- Fecha: 2026-05-05
-- Tarea: 1 de 11 del plan "Restricción de visibilidad en consultas"
--
-- Cambios:
--   1. Agrega columnas restriction_reason, restricted_at, restricted_by
--      a la tabla consultations. (is_private ya existe con default false.)
--   2. Crea la tabla consultation_shared_with (preparatoria para Modelo B
--      de whitelist explícita; queda vacía en MVP).
--   3. Habilita RLS en consultation_shared_with con policy mínima.
--   4. Agrega COMMENTs documentando significado de columnas y roles válidos.
--
-- NO toca:
--   - Las policies actuales de consultations (eso es Tarea 3).
--   - Las funciones helper de RLS (eso es Tarea 2).
--   - La función insert_audit_log (eso es Tarea 4).
-- ============================================================================

-- 1. Columnas nuevas en consultations -----------------------------------------

ALTER TABLE consultations ADD COLUMN IF NOT EXISTS restriction_reason text;
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS restricted_at      timestamptz;
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS restricted_by      uuid REFERENCES profiles(id);

COMMENT ON COLUMN consultations.is_private IS
  'Si true, la consulta es visible solo para: el médico autor, el paciente, '
  'profesionales en consultation_shared_with, y superadmin. Modelo A activo, '
  'Modelo B preparado vía consultation_shared_with.';

COMMENT ON COLUMN consultations.restriction_reason IS
  'Motivo opcional ingresado por el médico al restringir la consulta. '
  'NUNCA loguear en audit_logs metadata (es PHI implícita).';

COMMENT ON COLUMN consultations.restricted_at IS
  'Timestamp del último cambio de is_private a true.';

COMMENT ON COLUMN consultations.restricted_by IS
  'Profile que ejecutó la última restricción. Para auditoría — debe coincidir '
  'con el médico autor (RLS lo garantiza vía policy de UPDATE).';

-- 2. Tabla consultation_shared_with -------------------------------------------

CREATE TABLE consultation_shared_with (
  consultation_id uuid NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
  doctor_id       uuid NOT NULL REFERENCES doctors(id)       ON DELETE CASCADE,
  granted_by      uuid REFERENCES profiles(id),
  granted_at      timestamptz DEFAULT now(),
  PRIMARY KEY (consultation_id, doctor_id)
);

CREATE INDEX idx_csw_doctor_id ON consultation_shared_with (doctor_id);

COMMENT ON TABLE consultation_shared_with IS
  'Whitelist de médicos con acceso explícito a consultas restringidas (Modelo B). '
  'Vacía en MVP (Modelo A). Se llena cuando un médico autor decide compartir una '
  'consulta restringida con colegas específicos.';

-- 3. RLS en consultation_shared_with ------------------------------------------

ALTER TABLE consultation_shared_with ENABLE ROW LEVEL SECURITY;

CREATE POLICY "csw_author_manages"
  ON consultation_shared_with
  FOR ALL
  USING (
    consultation_id IN (
      SELECT c.id
        FROM consultations c
        JOIN doctors d ON d.id = c.doctor_id
       WHERE d.user_id = auth.uid()
    )
  )
  WITH CHECK (
    consultation_id IN (
      SELECT c.id
        FROM consultations c
        JOIN doctors d ON d.id = c.doctor_id
       WHERE d.user_id = auth.uid()
    )
  );

-- 4. Documentación del rol OWNER ----------------------------------------------

COMMENT ON COLUMN profiles.role IS
  'Roles válidos: superadmin | ADMIN | OWNER | MEDICO | RECEPCIONISTA | PACIENTE | PACIENTE_DESCONOCIDO. '
  'OWNER = ADMIN + MEDICO en la misma persona (tiene fila en doctors). '
  'Accede a HCD como médico (vía su doctors.id), no como admin.';
