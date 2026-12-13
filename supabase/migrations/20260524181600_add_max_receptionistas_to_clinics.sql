BEGIN;

-- Las clínicas existentes recibirán el valor por defecto (1) automáticamente.
-- No se requiere UPDATE adicional.
ALTER TABLE clinics
  ADD COLUMN max_receptionistas integer NOT NULL DEFAULT 1;

ALTER TABLE clinics
  ADD CONSTRAINT clinics_max_receptionistas_non_negative
    CHECK (max_receptionistas >= 0);

COMMENT ON COLUMN clinics.max_receptionistas IS
  'Cuota máxima de usuarios con rol RECEPCIONISTA que un OWNER puede crear en esta clínica. '
  'La validación se aplica en la Edge Function create-staff-user antes de insertar el registro.';

COMMIT;
