ALTER TABLE public.doctors
  ADD COLUMN IF NOT EXISTS matricula_emisor TEXT,
  ADD COLUMN IF NOT EXISTS matricula_provincia TEXT,
  ADD COLUMN IF NOT EXISTS matricula_estado TEXT
    CHECK (matricula_estado IN ('HABILITADA', 'DESHABILITADA')),
  ADD COLUMN IF NOT EXISTS sisa_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sisa_verified_by UUID REFERENCES public.profiles(id);

COMMENT ON COLUMN public.doctors.matricula_emisor IS
  'Colegio o ministerio que emitió la matrícula (ej: "Colegio de Médicos - Segunda Circunscripción"). Origen: REFEPS/SISA.';
COMMENT ON COLUMN public.doctors.matricula_provincia IS
  'Provincia argentina donde está habilitada la matrícula.';
COMMENT ON COLUMN public.doctors.matricula_estado IS
  'Estado actual de la matrícula: HABILITADA o DESHABILITADA.';
COMMENT ON COLUMN public.doctors.sisa_verified_at IS
  'Fecha en que un Admin verificó visualmente la matrícula contra REFEPS. NULL = no verificada.';
COMMENT ON COLUMN public.doctors.sisa_verified_by IS
  'Admin (profiles.id) que marcó la verificación. Para auditoría.';
