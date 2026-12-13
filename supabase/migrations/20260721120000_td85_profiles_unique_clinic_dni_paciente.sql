-- TD85: gate de piloto — barrera en DB contra fichas de paciente duplicadas
-- por DNI dentro de una clínica. La dedup era 100% aplicativa (RPCs
-- create_patient_staff_doctor, f14_2_rpc_import_patients,
-- FSIGNUP_rpc_registrar_paciente_autoservicio), sin constraint de respaldo.
--
-- dni y clinic_id viven en profiles (tabla de identidad compartida por
-- todos los roles), no en patients — sobrevivieron a F01.2. El filtro
-- role = 'PACIENTE' es obligatorio: sin él, un ADMIN/OWNER/MEDICO/
-- RECEPCIONISTA con el mismo DNI en la misma clínica colisionaría contra
-- el índice (mismo riesgo que Bug #5).

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_clinic_dni_paciente_unique
  ON public.profiles (clinic_id, dni)
  WHERE role = 'PACIENTE' AND dni IS NOT NULL AND dni <> '';
