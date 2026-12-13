\echo '=== Smoke test F04 — invariantes post-seed ==='

\echo '\n[1] Clinics: debe haber exactamente 7 (4 representativas + 3 relleno F05.2)'
SELECT CASE WHEN COUNT(*) = 7 THEN 'PASS' ELSE 'FAIL: '||COUNT(*) END AS resultado FROM clinics;

\echo '\n[2] Staff profiles: debe haber 17 con role IN (ADMIN, OWNER, MEDICO, RECEPCIONISTA)'
-- 8 ADMIN (2 representativos + 6 relleno F05.2) + 5 MEDICO (incl. Nutrición F-HCD-VERT.2a)
-- + 2 OWNER + 2 RECEPCIONISTA. Fuente: scripts/.local/seed-credentials.json → staff.
SELECT CASE WHEN COUNT(*) = 17 THEN 'PASS' ELSE 'FAIL: '||COUNT(*) END
FROM profiles WHERE role IN ('ADMIN','OWNER','MEDICO','RECEPCIONISTA');

\echo '\n[3] Todos los staff tienen profiles.user_id = profiles.id'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' staff con id != user_id' END
FROM profiles WHERE role IN ('ADMIN','OWNER','MEDICO','RECEPCIONISTA') AND (user_id IS NULL OR user_id != id);

\echo '\n[4] OWNER tiene fila en doctors (F-BUG4)'
SELECT CASE WHEN COUNT(*) = 2 THEN 'PASS' ELSE 'FAIL: '||COUNT(*) END
FROM doctors d JOIN profiles p ON p.id = d.id WHERE p.role = 'OWNER';

\echo '\n[5] Pacientes: 25 totales, 4 con user_id NOT NULL y 21 con user_id NULL'
SELECT CASE
  WHEN COUNT(*) = 25 AND COUNT(user_id) = 4 AND (COUNT(*) - COUNT(user_id)) = 21 THEN 'PASS'
  ELSE 'FAIL: total='||COUNT(*)||' con_user='||COUNT(user_id)||' sin_user='||(COUNT(*) - COUNT(user_id))
END
FROM profiles WHERE role = 'PACIENTE';

\echo '\n[6] Todo paciente tiene fila en patients (PK compartida)'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' pacientes sin fila en patients' END
FROM profiles p WHERE p.role = 'PACIENTE' AND NOT EXISTS (SELECT 1 FROM patients WHERE id = p.id);

\echo '\n[7] Todas las consultations tienen doctor_id (Bug #13)'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' consultations con doctor_id NULL' END
FROM consultations WHERE doctor_id IS NULL;

\echo '\n[8] Todo appointment tiene clinic_id consistente con doctor_id'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' appointments con clinic_id desalineado' END
FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE a.clinic_id != d.clinic_id;

\echo '\n[9] Schedules: 52 filas totales, todas con clinic_id NOT NULL (post-F02.4)'
-- 48 hasta T-BACKUP-REGIMEN.3b + 4 del doctor de Nutrición (uuid 015), que
-- 06-clinical.mjs usaba sin agenda y dejaba el assert [10] en rojo (.3c).
SELECT CASE
  WHEN COUNT(*) = 52 AND COUNT(clinic_id) = 52 THEN 'PASS'
  ELSE 'FAIL: total='||COUNT(*)||' con_clinic='||COUNT(clinic_id)
END
FROM schedules;

\echo '\n[10] Cada médico tiene al menos una fila en schedules'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' médicos sin agenda' END
FROM doctors d WHERE NOT EXISTS (SELECT 1 FROM schedules WHERE doctor_id = d.id);

\echo '\n[11] Invariante ATENDIDO ↔ 1 consultation (§4.4 CONTEXT)'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' appointments ATENDIDO sin exactamente 1 consultation' END
FROM appointments a
WHERE a.status = 'ATENDIDO'
  AND (SELECT COUNT(*) FROM consultations c WHERE c.appointment_id = a.id) != 1;

\echo '\n[12] clinic_id NOT NULL en tablas F02 (patient_backgrounds, active_medications, studies_and_results, system_settings)'
SELECT CASE WHEN total = 0 THEN 'PASS' ELSE 'FAIL: '||total||' filas con clinic_id NULL' END FROM (
  SELECT
    (SELECT COUNT(*) FROM patient_backgrounds WHERE clinic_id IS NULL) +
    (SELECT COUNT(*) FROM active_medications WHERE clinic_id IS NULL) +
    (SELECT COUNT(*) FROM studies_and_results WHERE clinic_id IS NULL) +
    (SELECT COUNT(*) FROM system_settings WHERE clinic_id IS NULL) AS total
) t;

\echo '\n[13] Appointments futuros tienen status CONFIRMADO/PENDIENTE'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' turnos futuros con estado inválido' END
FROM appointments
WHERE appointment_date > (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
  AND status NOT IN ('CONFIRMADO','PENDIENTE');

\echo '\n[14] Multi-tenant: un paciente no aparece en appointments de dos clínicas'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: leak cross-clínica detectado' END
FROM appointments a1 JOIN appointments a2 ON a1.patient_id = a2.patient_id
WHERE a1.clinic_id != a2.clinic_id;

\echo '\n[15] NHC formato: cada paciente con NHC respeta {INICIALES}-{DNI}'
SELECT CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'FAIL: '||COUNT(*)||' NHC mal formados' END
FROM patients WHERE nhc IS NOT NULL AND nhc !~ '^[A-ZÁÉÍÓÚÑ]+-[0-9]+$';

\echo '\n=== Fin smoke test ==='
