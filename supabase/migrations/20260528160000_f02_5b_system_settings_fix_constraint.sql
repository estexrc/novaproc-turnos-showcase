-- F02.5b: habilitar multi-tenant en system_settings
-- Problema detectado en F02.6 smoke test: CHECK (id = 1) bloqueaba INSERTs
-- para clínicas adicionales. La migración F02.5 agregó UNIQUE(clinic_id) pero
-- no removió el singleton guard ni convirtió id a secuencia.

-- 1. Drop del singleton guard
ALTER TABLE system_settings DROP CONSTRAINT one_row_only;

-- 2. Secuencia empezando en 2 (id=1 ya existe para la clínica original)
CREATE SEQUENCE system_settings_id_seq
  START WITH 2
  OWNED BY system_settings.id;

-- 3. id pasa a usar la secuencia como default
ALTER TABLE system_settings
  ALTER COLUMN id SET DEFAULT nextval('system_settings_id_seq');
