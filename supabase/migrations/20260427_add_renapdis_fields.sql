-- Migration: Add ReNaPDiS mandatory fields for medical prescriptions
-- Standard: ReNaPDiS / Resolucion RL-2024-91317760-APN-SSVEIYES#MS

-- 1. Add professional data to doctors
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS refeps_id TEXT;
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS jurisdiction TEXT;

-- 2. Add clinic address to clinics
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS address TEXT;

-- 3. Add long numeric ID and full snapshot to prescriptions
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS recipe_id_long TEXT;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS renapdis_data JSONB DEFAULT '{}'::jsonb;

-- Comment on columns for clarity
COMMENT ON COLUMN doctors.refeps_id IS 'ID del Registro Federal de Establecimientos de Salud (Profesionales)';
COMMENT ON COLUMN doctors.jurisdiction IS 'Jurisdicción del profesional (ej: Colegio de Médicos Sta Fe 2da)';
COMMENT ON COLUMN clinics.address IS 'Domicilio físico de la clínica (obligatorio en recetas)';
COMMENT ON COLUMN prescriptions.recipe_id_long IS 'Identificador numérico largo para cumplimiento ReNaPDiS';
COMMENT ON COLUMN prescriptions.renapdis_data IS 'Snapshot completo del Núcleo de Datos ReNaPDiS al momento de la emisión';
