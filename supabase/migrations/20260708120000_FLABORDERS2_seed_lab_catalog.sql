BEGIN;

-- ---------------------------------------------------------------------
-- F-LAB-ORDERS.2 — seed del catálogo de determinaciones (lab_catalog).
-- Data de referencia GLOBAL (precedente health_insurances): va por
-- migración, no por seed.sql, para que db push la lleve a prod.
--
-- D12: UNIQUE(nombre) en lab_catalog — previene duplicados y hace el
-- seed idempotente vía ON CONFLICT DO NOTHING.
--
-- Lista curada de 77 determinaciones / 15 categorías. La revisión de la
-- médica entra después como migración .2b (no en esta tarjeta).
-- ---------------------------------------------------------------------

ALTER TABLE public.lab_catalog
  ADD CONSTRAINT lab_catalog_nombre_key UNIQUE (nombre);

INSERT INTO public.lab_catalog (nombre, unidad_sugerida, categoria, es_cualitativo) VALUES
  ('Hematocrito', '%', 'Hemograma', false),
  ('Hemoglobina', 'g/dL', 'Hemograma', false),
  ('Glóbulos rojos', 'mill/mm³', 'Hemograma', false),
  ('Glóbulos blancos', '/mm³', 'Hemograma', false),
  ('Plaquetas', '/mm³', 'Hemograma', false),
  ('Eritrosedimentación (VSG)', 'mm/h', 'Hemograma', false),
  ('Reticulocitos', '%', 'Hemograma', false),
  ('Fórmula leucocitaria', NULL, 'Hemograma', true),
  ('Grupo sanguíneo y factor Rh', NULL, 'Hemograma', true),
  ('Glucemia', 'mg/dL', 'Química básica', false),
  ('Urea', 'mg/dL', 'Química básica', false),
  ('Creatinina', 'mg/dL', 'Química básica', false),
  ('Ácido úrico', 'mg/dL', 'Química básica', false),
  ('Proteínas totales', 'g/dL', 'Química básica', false),
  ('Albúmina', 'g/dL', 'Química básica', false),
  ('Amilasa', 'U/L', 'Química básica', false),
  ('Lipasa', 'U/L', 'Química básica', false),
  ('Colesterol total', 'mg/dL', 'Perfil lipídico', false),
  ('Colesterol HDL', 'mg/dL', 'Perfil lipídico', false),
  ('Colesterol LDL', 'mg/dL', 'Perfil lipídico', false),
  ('Triglicéridos', 'mg/dL', 'Perfil lipídico', false),
  ('TGO (AST)', 'U/L', 'Hepatograma', false),
  ('TGP (ALT)', 'U/L', 'Hepatograma', false),
  ('Fosfatasa alcalina', 'U/L', 'Hepatograma', false),
  ('GGT', 'U/L', 'Hepatograma', false),
  ('Bilirrubina total', 'mg/dL', 'Hepatograma', false),
  ('Bilirrubina directa', 'mg/dL', 'Hepatograma', false),
  ('Sodio', 'mEq/L', 'Ionograma', false),
  ('Potasio', 'mEq/L', 'Ionograma', false),
  ('Cloro', 'mEq/L', 'Ionograma', false),
  ('Calcio', 'mg/dL', 'Ionograma', false),
  ('Magnesio', 'mg/dL', 'Ionograma', false),
  ('Fósforo', 'mg/dL', 'Ionograma', false),
  ('TSH', 'µUI/mL', 'Tiroides', false),
  ('T4 libre', 'ng/dL', 'Tiroides', false),
  ('T3', 'ng/dL', 'Tiroides', false),
  ('Anticuerpos anti-TPO (ATPO)', 'UI/mL', 'Tiroides', false),
  ('Hemoglobina glicosilada (HbA1c)', '%', 'Metabólico', false),
  ('Insulina', 'µUI/mL', 'Metabólico', false),
  ('PTOG - Curva de glucemia (P75)', 'mg/dL', 'Metabólico', false),
  ('Ferremia', 'µg/dL', 'Perfil de hierro', false),
  ('Ferritina', 'ng/mL', 'Perfil de hierro', false),
  ('Transferrina', 'mg/dL', 'Perfil de hierro', false),
  ('Vitamina D (25-OH)', 'ng/mL', 'Vitaminas', false),
  ('Vitamina B12', 'pg/mL', 'Vitaminas', false),
  ('Ácido fólico', 'ng/mL', 'Vitaminas', false),
  ('Tiempo de protrombina', '%', 'Coagulación', false),
  ('KPTT', 'seg', 'Coagulación', false),
  ('RIN', NULL, 'Coagulación', false),
  ('Orina completa', NULL, 'Orina', true),
  ('Urocultivo', NULL, 'Orina', true),
  ('Microalbuminuria', 'mg/24 h', 'Orina', false),
  ('Proteinuria de 24 h', 'mg/24 h', 'Orina', false),
  ('Clearance de creatinina', 'mL/min', 'Orina', false),
  ('VDRL', NULL, 'Serología', true),
  ('HIV', NULL, 'Serología', true),
  ('Hepatitis B (HBsAg)', NULL, 'Serología', true),
  ('Anti-HBs (Ac. anti-HBsAg)', NULL, 'Serología', true),
  ('Hepatitis C', NULL, 'Serología', true),
  ('Chagas', NULL, 'Serología', true),
  ('Toxoplasmosis (IgG/IgM)', NULL, 'Serología', true),
  ('Rubéola (IgG)', NULL, 'Serología', true),
  ('FAN (Factor antinuclear)', NULL, 'Inmunología', true),
  ('Factor reumatoideo', 'UI/mL', 'Inmunología', false),
  ('ASTO (Antiestreptolisina O)', 'UI/mL', 'Inmunología', false),
  ('PSA', 'ng/mL', 'Hormonas', false),
  ('Prolactina', 'ng/mL', 'Hormonas', false),
  ('FSH', 'mUI/mL', 'Hormonas', false),
  ('LH', 'mUI/mL', 'Hormonas', false),
  ('Estradiol', 'pg/mL', 'Hormonas', false),
  ('Testosterona', 'ng/dL', 'Hormonas', false),
  ('Progesterona', 'ng/mL', 'Hormonas', false),
  ('Subunidad β-hCG (cuantitativa)', 'mUI/mL', 'Hormonas', false),
  ('Cortisol', 'µg/dL', 'Hormonas', false),
  ('PCR (Proteína C reactiva)', 'mg/L', 'Otros', false),
  ('CPK', 'U/L', 'Otros', false),
  ('LDH', 'U/L', 'Otros', false)
ON CONFLICT (nombre) DO NOTHING;

COMMIT;
