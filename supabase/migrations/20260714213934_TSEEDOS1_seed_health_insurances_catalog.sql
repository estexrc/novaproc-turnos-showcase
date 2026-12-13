BEGIN;

-- ---------------------------------------------------------------------
-- T-SEED-OBRAS-SOCIALES.1 — migración de datos idempotente del catálogo
-- health_insurances. Fecha: 2026-07-14.
--
-- D1: fuente canónica = migración de datos idempotente
--     (INSERT ... ON CONFLICT (name) DO NOTHING, precedente FLABORDERS2),
--     contenido literal del dump PROD (scripts/.local/hi-dump-prod.json,
--     100 filas verificadas). El seed nunca inserta filas de catálogo.
-- D2: UNIQUE(name) ya existe desde el baseline — sin ALTER, solo INSERT.
--     Dump PROD sin duplicados de name (query b = 0 filas).
-- D3: "Particular / Sin Cobertura" sí existe como fila en PROD (0 refs);
--     el canónico de "sin cobertura" sigue siendo FK NULL — la fila se
--     desactiva (D4), no se borra.
-- D4: "Particular / Sin Cobertura" y "AcaSalud" (duplica a "Avalian (ex
--     ACA Salud)", mismo rnos 500986) van con is_active=false en el
--     INSERT + UPDATE idempotente que las desactiva también en PROD,
--     donde el ON CONFLICT no toca filas existentes. Ambas con 0 refs
--     entrantes → sin DELETE, reversible.
-- D5: "Otra" queda activa (válvula para coberturas no listadas).
-- D6: se suma "Swiss Medical" (hueco real del catálogo, ver seed .2).
--
-- Referencia: docs/audits/AUDIT-T-SEED-OBRAS-SOCIALES-as-is.md
--             docs/features/active/T-SEED-OBRAS-SOCIALES.md (D1-D6)
-- ---------------------------------------------------------------------

INSERT INTO public.health_insurances (name, is_active, type, slug, rnos_code, region, notes) VALUES
  ('AcaSalud', false, 'Prepaga', 'ACASALUD', 500986, 'Nacional', ''),
  ('Accord Salud / UPCN', true, 'Obra Social', 'ACCORD', 500940, 'Nacional', ''),
  ('Alianza Médica', true, 'Prepaga', 'ALIANZA_MEDICA', NULL, 'Rosario/SF', 'Cubre OSCEP (comercio prov. SF), Jockey Club, Guincheros y otros gremios regionales.'),
  ('AMICA (Clínica Privada Alcorta)', true, 'Cobertura Gremial', 'AMICA_ROSARIO', NULL, 'Rosario/SF', 'Asociación Mutual de la Industria de la Construcción. Cubre en Clínica Alcorta'),
  ('AMOEIAG', true, 'Obra Social', 'AMOEIAG', NULL, 'Rosario/SF', 'Asoc. Mutual de Obreros y Empleados de la Industria Aceitera y Grasera. Clave en Gran Rosario'),
  ('AMR Salud', true, 'Prepaga', 'AMR_SALUD', 1194, 'Rosario/SF', 'Prepaga de la red AMR (Asoc. Médica de Rosario). Cubre Hospital Español, Clínica del Rosario y otros.'),
  ('Amsterdam Salud', true, 'Prepaga', 'AMSTERDAM_SALUD', NULL, 'Rosario/SF', 'Prepaga regional. Cubre también URGARA (Unión Revista Gráfica).'),
  ('AMUR Salud', true, 'Prepaga', 'AMUR_SALUD', NULL, 'Rosario/SF', 'Prepaga/mutual local con amplia gama de planes.'),
  ('APREPA', true, 'Obra Social', 'APREPA', NULL, 'Nacional', 'Asoc. de Profesionales de la Rep. Argentina. Admitida en principales sanatorios rosarinos'),
  ('APSOT / FSST', true, 'Obra Social', 'APSOT', NULL, 'Rosario/SF', 'Asociación de Profesionales y Supervisores del Transporte. Gremio muy activo en Rosario'),
  ('ASE', true, 'Obra Social', 'ASE', 500940, 'Nacional', ''),
  ('Asoc. Española de Rosario', true, 'Cobertura Gremial', 'ASOC_ESPAÑOLA_ROSARIO', NULL, 'Rosario', 'Histórica asociación mutual española de Rosario. Prestador y cobertura local'),
  ('Avalian (ex ACA Salud)', true, 'Prepaga', 'AVALIAN', 500986, 'Nacional', ''),
  ('Boreal', true, 'Prepaga', 'BOREAL', NULL, 'Interior', ''),
  ('Británica Salud', true, 'Prepaga', 'BRITANICA_SALUD', NULL, 'Rosario/SF', 'Prepaga local con cartilla en sanatorios rosarinos. Planes: BS 1200 a 1900, BS 5000-5600, Pulso'),
  ('Caja de Ingeniería', true, 'Obra Social', 'CAJA_INGENIERIA', NULL, 'Santa Fe', ''),
  ('Caja Forense', true, 'Obra Social', 'CAJA_FORENSE', NULL, 'Santa Fe', ''),
  ('Centro Médico del Rosario', true, 'Prepaga', 'CENTRO_MEDICO_ROSARIO', 501510, 'Rosario', ''),
  ('Colegio de Cs. Económicas de Rosario', true, 'Cobertura Gremial', 'CIENCIAS_ECONOMICAS', NULL, 'Rosario', 'Cobertura para Contadores y Licenciados de Rosario. Requiere matrícula activa'),
  ('Consolidar Salud', true, 'Prepaga', 'CONSOLIDAR_SALUD', 500801, 'Nacional', ''),
  ('DASUTEN', true, 'Obra Social', 'DASUTEN', NULL, 'Nacional', ''),
  ('Docthos', true, 'Prepaga', 'DOCTHOS', 500803, 'Nacional', ''),
  ('EnSalud', true, 'Prepaga', 'ENSALUD', 500825, 'Nacional', ''),
  ('Esalud', true, 'Prepaga', 'ESALUD', 500825, 'Nacional', ''),
  ('Famyl', true, 'Prepaga', 'FAMYL', 500808, 'Nacional', ''),
  ('Federada Salud', true, 'Prepaga', 'FEDERADA', 500810, 'Nacional', ''),
  ('Galeno', true, 'Prepaga', 'GALENO', 500867, 'Nacional', ''),
  ('Hominis', true, 'Prepaga', 'HOMINIS', 500821, 'Nacional', ''),
  ('Hospital Italiano', true, 'Prepaga', 'HOSPITAL_ITALIANO', 500823, 'Nacional', ''),
  ('IAPOS', true, 'Obra Social', 'IAPOS', NULL, 'Santa Fe', 'Empleados prov. Santa Fe'),
  ('Intermedical', true, 'Prepaga', 'INTERMEDICAL', 500829, 'Rosario/SF', 'Muy presente en Rosario'),
  ('IPSUSS', true, 'Prepaga', 'IPSUSS', 500831, 'Nacional', ''),
  ('Jerárquicos Salud', true, 'Prepaga', 'JERARQUICOS', 500820, 'Nacional', ''),
  ('Luis Pasteur', true, 'Prepaga', 'LUIS_PASTEUR', 500812, 'Nacional', ''),
  ('Medicus', true, 'Prepaga', 'MEDICUS', 500830, 'Nacional', ''),
  ('Medifé', true, 'Prepaga', 'MEDIFE', 500840, 'Nacional', ''),
  ('MedyCorp', true, 'Prepaga', 'MEDYCORP', 500839, 'Nacional', ''),
  ('Nobis', true, 'Prepaga', 'NOBIS', 500850, 'Interior', 'Fuerte en NOA/NEA'),
  ('Obra Social Arte de Curar', true, 'Obra Social', 'ARTE_CURAR', NULL, 'Santa Fe', ''),
  ('Omint', true, 'Prepaga', 'OMINT', 500855, 'Nacional', ''),
  ('OPDEA', true, 'Obra Social', 'OPDEA', 500118, 'Nacional', ''),
  ('OSAP', true, 'Obra Social', 'OSAP', 500118, 'Nacional', ''),
  ('OSAPM', true, 'Obra Social', 'OSAPM', 500115, 'Nacional', ''),
  ('OSCEP (Empleados de Comercio Prov. Santa Fe)', true, 'Obra Social', 'OSCEP', NULL, 'Santa Fe', 'Gremio de comercio prov. SF. Muy presente en Rosario. Opera a través de Alianza Médica'),
  ('OSCTCP', true, 'Obra Social', 'OSCTCP', 500118, 'Nacional', ''),
  ('OSDE', true, 'Obra Social', 'OSDE', 500807, 'Nacional', ''),
  ('OSDEIV', true, 'Obra Social', 'OSDEIV', 500807, 'Nacional', ''),
  ('OSDEPYM', true, 'Obra Social', 'OSDEPYM', 500120, 'Nacional', ''),
  ('OSDIB', true, 'Obra Social', 'OSDIB', 500118, 'Nacional', ''),
  ('OSDIPP', true, 'Obra Social', 'OSDIPP', 500145, 'Nacional', ''),
  ('OSDOP', true, 'Obra Social', 'OSDOP', 500060, 'Nacional', ''),
  ('OSECAC (Empleados de Comercio)', true, 'Obra Social', 'OSECAC', 500040, 'Nacional', ''),
  ('OSFOT', true, 'Obra Social', 'OSFOT', 500140, 'Nacional', ''),
  ('OSIAD', true, 'Obra Social', 'OSIAD', 500146, 'Nacional', ''),
  ('OSJAP', true, 'Obra Social', 'OSJAP', 500170, 'Nacional', ''),
  ('OSMATA', true, 'Obra Social', 'OSMATA', 500050, 'Nacional', ''),
  ('OSMEC', true, 'Obra Social', 'OSMEC', 500173, 'Nacional', ''),
  ('OSMMEDT', true, 'Obra Social', 'OSMMEDT', 500140, 'Nacional', ''),
  ('OSPA', true, 'Obra Social', 'OSPA', 500115, 'Nacional', ''),
  ('OSPAGA (Aguas Gaseosas)', true, 'Obra Social', 'OSPAGA', NULL, 'Rosario/SF', 'OS de la Industria de Aguas Gaseosas. Presente en cartilla del Hospital Español Rosario'),
  ('OSPATCA', true, 'Obra Social', 'OSPATCA', 500118, 'Nacional', ''),
  ('OSPB', true, 'Obra Social', 'OSPB', 500115, 'Nacional', ''),
  ('OSPC', true, 'Obra Social', 'OSPC', 500115, 'Nacional', ''),
  ('OSPD', true, 'Obra Social', 'OSPD', 500115, 'Nacional', ''),
  ('OSPE', true, 'Obra Social', 'OSPE', 500115, 'Nacional', ''),
  ('OSPE (Petroleros)', true, 'Obra Social', 'OSPE', 500146, 'Nacional', ''),
  ('OSPECA', true, 'Obra Social', 'OSPECA', 500146, 'Nacional', ''),
  ('OSPEP', true, 'Obra Social', 'OSPEP', 500140, 'Nacional', ''),
  ('OSPERYH', true, 'Obra Social', 'OSPERYH', 500080, 'Nacional', ''),
  ('OSPES', true, 'Obra Social', 'OSPES', 500173, 'Nacional', ''),
  ('OSPESA', true, 'Obra Social', 'OSPESA', 500146, 'Nacional', ''),
  ('OSPF', true, 'Obra Social', 'OSPF', 500115, 'Nacional', ''),
  ('OSPG', true, 'Obra Social', 'OSPG', 500115, 'Nacional', ''),
  ('OSPH', true, 'Obra Social', 'OSPH', 500115, 'Nacional', ''),
  ('OSPI', true, 'Obra Social', 'OSPI', 500115, 'Nacional', ''),
  ('OSPIC', true, 'Obra Social', 'OSPIC', 500140, 'Nacional', ''),
  ('OSPIF', true, 'Obra Social', 'OSPIF', 500118, 'Nacional', ''),
  ('OSPIM', true, 'Obra Social', 'OSPIM', 500146, 'Nacional', ''),
  ('OSPJ', true, 'Obra Social', 'OSPJ', 500115, 'Nacional', ''),
  ('OSPL', true, 'Obra Social', 'OSPL', 500115, 'Nacional', ''),
  ('OSPLYF', true, 'Obra Social', 'OSPLYF', 500146, 'Nacional', ''),
  ('OSPM', true, 'Obra Social', 'OSPM', 500115, 'Nacional', ''),
  ('OSPN', true, 'Obra Social', 'OSPN', 500115, 'Nacional', ''),
  ('OSPP', true, 'Obra Social', 'OSPP', 500115, 'Nacional', ''),
  ('OSPQ', true, 'Obra Social', 'OSPQ', 500115, 'Nacional', ''),
  ('OSPSA', true, 'Obra Social', 'OSPSA', 500173, 'Nacional', ''),
  ('OSPTV', true, 'Obra Social', 'OSPTV', 500170, 'Nacional', ''),
  ('OSSEG', true, 'Obra Social', 'OSSEG', 500170, 'Nacional', ''),
  ('OSTCP', true, 'Obra Social', 'OSTCP', 500120, 'Nacional', ''),
  ('OSTEL', true, 'Obra Social', 'OSTEL', 500173, 'Nacional', ''),
  ('OSTRAC', true, 'Obra Social', 'OSTRAC', 500070, 'Nacional', ''),
  ('OSUTHGRA (Gastronómicos)', true, 'Obra Social', 'OSUTHGRA', 500118, 'Nacional', ''),
  ('Otra', true, 'Particular', 'OTRA', NULL, 'Nacional', ''),
  ('PAMI', true, 'Obra Social', 'PAMI', 500080, 'Nacional', 'Pasivos. Código CUIL requerido'),
  ('Particular / Sin Cobertura', false, 'Particular', 'PARTICULAR', NULL, 'Nacional', ''),
  ('Plenit Medicina Prepaga', true, 'Prepaga', 'PLENIT', NULL, 'Rosario', 'Del Grupo Sanatorio de la Mujer. Sede: Córdoba 1883, Rosario. Planes: Live, Next, Kids, Exclusivo, Premium'),
  ('Prevención Salud', true, 'Prepaga', 'PREVENCION_SALUD', 500880, 'Nacional', 'Grupo Clarín'),
  ('Qualitas', true, 'Prepaga', 'QUALITAS', 500885, 'Nacional', ''),
  ('SADOP', true, 'Obra Social', 'SADOP', 500060, 'Nacional', ''),
  ('Sancor Salud', true, 'Obra Social', 'SANCOR_SALUD', 500986, 'Nacional', 'Fuerte en interior'),
  -- D6: hueco real del catálogo, no presente en el dump PROD
  ('Swiss Medical', true, 'Prepaga', 'SWISS_MEDICAL', NULL, 'Nacional', '')
ON CONFLICT (name) DO NOTHING;

-- D4: idempotente — en PROD estas filas ya existen (is_active=true) y el
-- ON CONFLICT anterior no las toca; este UPDATE las desactiva ahí también.
UPDATE public.health_insurances
  SET is_active = false
  WHERE name IN ('Particular / Sin Cobertura', 'AcaSalud');

COMMIT;
