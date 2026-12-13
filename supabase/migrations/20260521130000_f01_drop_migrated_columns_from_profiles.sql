-- F01.2: Drop 10 columnas de paciente de profiles — ya migradas a la tabla patients.
-- Parte del refactor profiles → patients/staff/doctors.
-- Migración anterior (F01.1): 20260521120000_f01_create_patients_staff_refactor_doctors.sql
-- Siguiente paso (F01.3): reescritura de RLS policies.

BEGIN;

-- ===== Sección 1: Guards pre-drop =====

-- Guard 1: conteo de profiles(PACIENTE) debe ser igual al de patients
DO $$
DECLARE
  v_profiles_paciente int;
  v_patients          int;
BEGIN
  SELECT COUNT(*) INTO v_profiles_paciente FROM public.profiles WHERE role = 'PACIENTE';
  SELECT COUNT(*) INTO v_patients          FROM public.patients;
  IF v_profiles_paciente <> v_patients THEN
    RAISE EXCEPTION
      'Guard 1 fallido: profiles(PACIENTE)=% ≠ patients=%. Revisar F01.1 antes de continuar.',
      v_profiles_paciente, v_patients;
  END IF;
END $$;

-- Guard 2: todo perfil PACIENTE tiene su fila correspondiente en patients
DO $$
DECLARE
  v_missing int;
BEGIN
  SELECT COUNT(*) INTO v_missing
  FROM public.profiles p
  WHERE p.role = 'PACIENTE'
    AND NOT EXISTS (SELECT 1 FROM public.patients pa WHERE pa.id = p.id);
  IF v_missing > 0 THEN
    RAISE EXCEPTION
      'Guard 2 fallido: % perfiles PACIENTE sin fila en patients. Copiar filas faltantes antes de continuar.',
      v_missing;
  END IF;
END $$;

-- Guard 3: integridad de la copia — los 10 campos son idénticos en ambas tablas
DO $$
DECLARE
  v_diffs int;
BEGIN
  SELECT COUNT(*) INTO v_diffs
  FROM public.profiles p
  JOIN public.patients pa ON pa.id = p.id
  WHERE p.role = 'PACIENTE'
    AND (
         p.nhc               IS DISTINCT FROM pa.nhc
      OR p.emergency_contact IS DISTINCT FROM pa.emergency_contact
      OR p.medical_notes     IS DISTINCT FROM pa.medical_notes
      OR p.coverage          IS DISTINCT FROM pa.coverage
      OR p.obra_social       IS DISTINCT FROM pa.obra_social
      OR p.numero_afiliado   IS DISTINCT FROM pa.numero_afiliado
      OR p.plan_obra_social  IS DISTINCT FROM pa.plan_obra_social
      OR p.ocupacion         IS DISTINCT FROM pa.ocupacion
      OR p.invitation_sent_at IS DISTINCT FROM pa.invitation_sent_at
      OR p.invitation_status  IS DISTINCT FROM pa.invitation_status
    );
  IF v_diffs > 0 THEN
    RAISE EXCEPTION
      'Guard 3 fallido: % filas con discrepancias entre profiles y patients. Revisar integridad de F01.1 antes de continuar.',
      v_diffs;
  END IF;
END $$;

-- ===== Sección 2: Drop de las 10 columnas =====
-- Sin CASCADE: si alguna policy, vista o función depende de estas columnas en profiles,
-- queremos que falle ruidosamente para resolverlo antes de F01.3.

ALTER TABLE public.profiles
  DROP COLUMN nhc,
  DROP COLUMN emergency_contact,
  DROP COLUMN medical_notes,
  DROP COLUMN coverage,
  DROP COLUMN obra_social,
  DROP COLUMN numero_afiliado,
  DROP COLUMN plan_obra_social,
  DROP COLUMN ocupacion,
  DROP COLUMN invitation_sent_at,
  DROP COLUMN invitation_status;

COMMIT;
