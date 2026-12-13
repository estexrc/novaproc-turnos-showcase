BEGIN;

-- ===== Sección 1: Crear tabla patients =====

CREATE TABLE IF NOT EXISTS public.patients (
  id                   uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  nhc                  text,
  emergency_contact    text,
  medical_notes        text,
  coverage             text,
  obra_social          text,
  numero_afiliado      text,
  plan_obra_social     text,
  ocupacion            text,
  invitation_sent_at   timestamptz,
  invitation_status    text NOT NULL DEFAULT 'pending'
                       CHECK (invitation_status IN ('pending','sent','delivered','bounced','complained','failed')),
  clinic_id            uuid REFERENCES public.clinics(id),
  created_at           timestamptz DEFAULT now(),
  updated_at           timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_patients_clinic_id ON public.patients(clinic_id);
CREATE INDEX IF NOT EXISTS idx_patients_nhc       ON public.patients(nhc) WHERE nhc IS NOT NULL;

-- ===== Sección 2: Crear tabla staff =====

CREATE TABLE IF NOT EXISTS public.staff (
  id          uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('ADMIN','OWNER','RECEPCIONISTA')),
  clinic_id   uuid NOT NULL REFERENCES public.clinics(id),
  hired_at    date,
  created_at  timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_clinic_id ON public.staff(clinic_id);
CREATE INDEX IF NOT EXISTS idx_staff_role      ON public.staff(role);

-- ===== Sección 3: Refactor de doctors — PK compartida con profiles =====

-- 3a. Validar que toda fila de doctors tiene user_id no nulo apuntando a profiles válido
DO $$
DECLARE
  v_orphans int;
BEGIN
  SELECT COUNT(*) INTO v_orphans
  FROM public.doctors d
  WHERE d.user_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = d.user_id);
  IF v_orphans > 0 THEN
    RAISE EXCEPTION 'Abort: % filas de doctors tienen user_id NULL o huérfano', v_orphans;
  END IF;
END $$;

-- 3b. Validar que no existan duplicados en doctors.user_id
DO $$
DECLARE
  v_dups int;
BEGIN
  SELECT COUNT(*) INTO v_dups FROM (
    SELECT user_id FROM public.doctors GROUP BY user_id HAVING COUNT(*) > 1
  ) x;
  IF v_dups > 0 THEN
    RAISE EXCEPTION 'Abort: % user_id duplicados en doctors', v_dups;
  END IF;
END $$;

-- 3c. Drop de FKs entrantes a doctors.id para poder cambiar la PK
ALTER TABLE public.appointments    DROP CONSTRAINT IF EXISTS appointments_doctor_id_fkey;
ALTER TABLE public.consultations   DROP CONSTRAINT IF EXISTS consultations_doctor_id_fkey;
ALTER TABLE public.medications     DROP CONSTRAINT IF EXISTS medications_doctor_id_fkey;
ALTER TABLE public.medical_records DROP CONSTRAINT IF EXISTS medical_records_doctor_id_fkey;
ALTER TABLE public.prescriptions   DROP CONSTRAINT IF EXISTS prescriptions_doctor_id_fkey;
ALTER TABLE public.schedules       DROP CONSTRAINT IF EXISTS schedules_doctor_id_fkey;

-- Drop PK actual de doctors
ALTER TABLE public.doctors DROP CONSTRAINT IF EXISTS doctors_pkey;

-- Reasignar doctor_id en tablas dependientes: old doctors.id → doctors.user_id
-- Debe hacerse antes de UPDATE doctors.id para poder correlacionar los valores
-- Drop temporal del constraint para permitir UPDATE de doctor_id
-- (el constraint se dispara en cualquier UPDATE aunque no toque appointment_date)
ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS appointments_date_not_past;

UPDATE public.appointments a
  SET doctor_id = d.user_id
  FROM public.doctors d
  WHERE a.doctor_id = d.id;

-- Recrear el constraint con NOT VALID (idéntico al estado original)
ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_date_not_past
  CHECK (appointment_date >= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)
  NOT VALID;

UPDATE public.consultations c
  SET doctor_id = d.user_id
  FROM public.doctors d
  WHERE c.doctor_id = d.id;

UPDATE public.medications m
  SET doctor_id = d.user_id
  FROM public.doctors d
  WHERE m.doctor_id = d.id;

UPDATE public.medical_records mr
  SET doctor_id = d.user_id
  FROM public.doctors d
  WHERE mr.doctor_id = d.id;

UPDATE public.schedules s
  SET doctor_id = d.user_id
  FROM public.doctors d
  WHERE s.doctor_id = d.id;

UPDATE public.prescriptions p
  SET doctor_id = d.user_id
  FROM public.doctors d
  WHERE p.doctor_id = d.id;

-- Reasignar doctors.id al valor de user_id (PK pasa a ser profiles.id)
UPDATE public.doctors SET id = user_id;

-- Recrear PK con el nuevo id
ALTER TABLE public.doctors ADD CONSTRAINT doctors_pkey PRIMARY KEY (id);

-- CASCADE: dropea automáticamente las 4 policies y la función is_consultation_author
-- que dependen de doctors.user_id. F01.3 recrea todas esas reglas RLS con el
-- patrón nuevo (doctors.id = auth.uid()).
-- Objetos que se dropean en cascada:
--   - policy "Los médicos ven todos sus turnos asignados" on appointments
--   - policy "consultations_insert_by_author" on consultations
--   - policy "consultations_select_with_restriction" on consultations
--   - policy "consultations_update_by_author" on consultations
--   - function public.is_consultation_author()
ALTER TABLE public.doctors DROP COLUMN user_id CASCADE;

-- Agregar FK doctors.id → profiles.id ON DELETE CASCADE (PK compartida)
ALTER TABLE public.doctors
  ADD CONSTRAINT doctors_id_fkey
  FOREIGN KEY (id) REFERENCES public.profiles(id) ON DELETE CASCADE;

-- Recrear FKs entrantes preservando ON DELETE rules originales
ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_doctor_id_fkey
  FOREIGN KEY (doctor_id) REFERENCES public.doctors(id) ON DELETE CASCADE;

ALTER TABLE public.consultations
  ADD CONSTRAINT consultations_doctor_id_fkey
  FOREIGN KEY (doctor_id) REFERENCES public.doctors(id) ON DELETE SET NULL;

ALTER TABLE public.medications
  ADD CONSTRAINT medications_doctor_id_fkey
  FOREIGN KEY (doctor_id) REFERENCES public.doctors(id) ON DELETE SET NULL;

ALTER TABLE public.medical_records
  ADD CONSTRAINT medical_records_doctor_id_fkey
  FOREIGN KEY (doctor_id) REFERENCES public.doctors(id);

ALTER TABLE public.prescriptions
  ADD CONSTRAINT prescriptions_doctor_id_fkey
  FOREIGN KEY (doctor_id) REFERENCES public.doctors(id);

ALTER TABLE public.schedules
  ADD CONSTRAINT schedules_doctor_id_fkey
  FOREIGN KEY (doctor_id) REFERENCES public.doctors(id) ON DELETE CASCADE;

-- ===== Sección 4: Copiar datos a patients desde profiles =====

INSERT INTO public.patients (
  id, nhc, emergency_contact, medical_notes, coverage,
  obra_social, numero_afiliado, plan_obra_social, ocupacion,
  invitation_sent_at, invitation_status, clinic_id, created_at, updated_at
)
SELECT
  id, nhc, emergency_contact, medical_notes, coverage,
  obra_social, numero_afiliado, plan_obra_social, ocupacion,
  invitation_sent_at,
  COALESCE(invitation_status, 'pending'),
  clinic_id, created_at, updated_at
FROM public.profiles
WHERE role = 'PACIENTE';

-- ===== Sección 5: Copiar datos a staff desde profiles =====

-- Solo roles staff con clinic_id NOT NULL (staff exige clinic_id NOT NULL)
INSERT INTO public.staff (id, role, clinic_id, created_at)
SELECT id, role, clinic_id, created_at
FROM public.profiles
WHERE role IN ('ADMIN','OWNER','RECEPCIONISTA')
  AND clinic_id IS NOT NULL;

-- Loguear filas salteadas por clinic_id NULL
DO $$
DECLARE
  v_skipped int;
BEGIN
  SELECT COUNT(*) INTO v_skipped
  FROM public.profiles
  WHERE role IN ('ADMIN','OWNER','RECEPCIONISTA')
    AND clinic_id IS NULL;
  IF v_skipped > 0 THEN
    RAISE NOTICE 'WARNING: % filas de staff salteadas por clinic_id NULL', v_skipped;
  END IF;
END $$;

-- ===== Sección 6: Validaciones post-migración =====

-- 6a. Conteo patients = profiles WHERE role='PACIENTE'
DO $$
DECLARE
  v_patients          int;
  v_profiles_paciente int;
BEGIN
  SELECT COUNT(*) INTO v_patients          FROM public.patients;
  SELECT COUNT(*) INTO v_profiles_paciente FROM public.profiles WHERE role = 'PACIENTE';
  IF v_patients <> v_profiles_paciente THEN
    RAISE EXCEPTION 'Validación 6a fallida: patients=% pero profiles(PACIENTE)=%',
      v_patients, v_profiles_paciente;
  END IF;
END $$;

-- 6b. Conteo staff = profiles con role staff y clinic_id NOT NULL
DO $$
DECLARE
  v_staff          int;
  v_profiles_staff int;
BEGIN
  SELECT COUNT(*) INTO v_staff FROM public.staff;
  SELECT COUNT(*) INTO v_profiles_staff
  FROM public.profiles
  WHERE role IN ('ADMIN','OWNER','RECEPCIONISTA')
    AND clinic_id IS NOT NULL;
  IF v_staff <> v_profiles_staff THEN
    RAISE EXCEPTION 'Validación 6b fallida: staff=% pero profiles(staff con clinic_id)=%',
      v_staff, v_profiles_staff;
  END IF;
END $$;

-- 6c. Todos los doctors tienen profile correspondiente (PK compartida correcta)
DO $$
DECLARE
  v_orphan_doctors int;
BEGIN
  SELECT COUNT(*) INTO v_orphan_doctors
  FROM public.doctors d
  WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = d.id);
  IF v_orphan_doctors > 0 THEN
    RAISE EXCEPTION 'Validación 6c fallida: % doctors sin profile correspondiente', v_orphan_doctors;
  END IF;
END $$;

-- 6d. Integridad de FKs en todas las tablas dependientes de doctors
DO $$
DECLARE
  v_bad int;
BEGIN
  SELECT COUNT(*) INTO v_bad
  FROM public.appointments
  WHERE doctor_id IS NOT NULL
    AND doctor_id NOT IN (SELECT id FROM public.doctors);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Validación 6d fallida: % appointments con doctor_id inválido', v_bad;
  END IF;

  SELECT COUNT(*) INTO v_bad
  FROM public.consultations
  WHERE doctor_id IS NOT NULL
    AND doctor_id NOT IN (SELECT id FROM public.doctors);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Validación 6d fallida: % consultations con doctor_id inválido', v_bad;
  END IF;

  SELECT COUNT(*) INTO v_bad
  FROM public.medications
  WHERE doctor_id IS NOT NULL
    AND doctor_id NOT IN (SELECT id FROM public.doctors);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Validación 6d fallida: % medications con doctor_id inválido', v_bad;
  END IF;

  SELECT COUNT(*) INTO v_bad
  FROM public.medical_records
  WHERE doctor_id IS NOT NULL
    AND doctor_id NOT IN (SELECT id FROM public.doctors);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Validación 6d fallida: % medical_records con doctor_id inválido', v_bad;
  END IF;

  SELECT COUNT(*) INTO v_bad
  FROM public.schedules
  WHERE doctor_id IS NOT NULL
    AND doctor_id NOT IN (SELECT id FROM public.doctors);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Validación 6d fallida: % schedules con doctor_id inválido', v_bad;
  END IF;

  SELECT COUNT(*) INTO v_bad
  FROM public.prescriptions
  WHERE doctor_id IS NOT NULL
    AND doctor_id NOT IN (SELECT id FROM public.doctors);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Validación 6d fallida: % prescriptions con doctor_id inválido', v_bad;
  END IF;
END $$;

-- 6e. PK compartida: todo doctor tiene profile con role MEDICO u OWNER
DO $$
DECLARE
  v_bad_role int;
BEGIN
  SELECT COUNT(*) INTO v_bad_role
  FROM public.doctors d
  WHERE d.id NOT IN (
    SELECT id FROM public.profiles WHERE role IN ('MEDICO','OWNER')
  );
  IF v_bad_role > 0 THEN
    RAISE EXCEPTION 'Validación 6e fallida: % doctors con profile de rol distinto a MEDICO/OWNER',
      v_bad_role;
  END IF;
END $$;

COMMIT;
