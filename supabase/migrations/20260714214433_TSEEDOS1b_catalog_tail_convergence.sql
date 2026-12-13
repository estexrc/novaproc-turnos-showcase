BEGIN;

-- ---------------------------------------------------------------------
-- T-SEED-OBRAS-SOCIALES.1b — adenda post-cierre (mismo día que .close,
-- fecha: 2026-07-14). Convergencia de la cola del catálogo tras un
-- incidente detectado post-push de la .1.
--
-- CAUSA RAÍZ: el SQL Editor del Dashboard de Supabase trunca la
-- visualización de resultados a 100 filas, sin aviso. El dump insumo de
-- la .1 y la query de referencias de §7 del audit venían cortados por
-- ese límite (ORDER BY name → la cola alfabética posterior a "Sancor
-- Salud" quedó oculta). El "~108" del audit original era correcto:
-- PROD tenía 108 filas reales antes del push de la .1; local/staging
-- quedaron en 101 tras la .1 (100 del dump truncado + "Swiss Medical"
-- D6), PROD en 109 (108 + "Swiss Medical", D6 insertó un hueco real).
--
-- Esta migración suma las 8 filas ocultas de la cola. Entre ellas,
-- "Swiss Medical Group" (Obra Social, rnos 500901, slug SWISS_MEDICAL)
-- ya existía oculta en PROD — el "hueco" diagnosticado en D6 era falso,
-- hoy PROD tiene 2 filas para la misma entidad (mismo caso que
-- "AcaSalud"/"Avalian" en D4 de la .1).
--
-- D7: inserción idempotente de las 8 filas de la cola. "Swiss Medical
--     Group" entra con el mismo tratamiento D4 de la .1: is_active=false,
--     0 refs entrantes, sin DELETE (reversible). Queda activa "Swiss
--     Medical" (D6 de la .1) — la fila versionada que consume el seed
--     (`scripts/seed/03-patients.mjs`). En PROD, donde "Swiss Medical
--     Group" ya existe activa, el ON CONFLICT no la toca; el UPDATE de
--     abajo la desactiva ahí también.
-- D8: "Swiss Medical" hereda `rnos_code=500901` de la fila que
--     reemplaza ("Swiss Medical Group"). UPDATE idempotente, solo si
--     `rnos_code` es NULL (no pisa un valor ya poblado en ningún
--     entorno).
--
-- Nota: el slug SWISS_MEDICAL queda duplicado entre "Swiss Medical" y
-- "Swiss Medical Group" — conocido y aceptado, no hay UNIQUE sobre
-- `slug` (solo sobre `name`). Copia verbatim del dato real de PROD.
--
-- Converge los 3 entornos en 109 filas / 3 inactivas ("Particular / Sin
-- Cobertura", "AcaSalud", "Swiss Medical Group"). En PROD la inserción
-- es no-op (ON CONFLICT DO NOTHING sobre las 8 filas, todas preexistentes).
--
-- Referencia: docs/audits/AUDIT-T-SEED-OBRAS-SOCIALES-as-is.md (Erratum #2)
--             docs/features/closed/T-SEED-OBRAS-SOCIALES.md (§.1b, D7/D8)
-- ---------------------------------------------------------------------

INSERT INTO public.health_insurances (name, is_active, type, slug, rnos_code, region, notes) VALUES
  ('Sistema Único de Salud', true, 'Prepaga', 'SISTEMA_UNICO_SALUD', 500910, 'Nacional', ''),
  ('Suma Salud', true, 'Prepaga', 'SUMA_SALUD', 500925, 'Nacional', ''),
  ('Swiss Medical Group', false, 'Obra Social', 'SWISS_MEDICAL', 500901, 'Nacional', ''), -- D7
  ('U.P.Norte', true, 'Prepaga', 'UPNORTE', 500940, 'NOA/NEA', ''),
  ('Unión Personal', true, 'Obra Social', 'UNION_PERSONAL', 500138, 'Nacional', ''),
  ('UOCRA (Construcción)', true, 'Obra Social', 'UOCRA', 500173, 'Nacional', ''),
  ('UOM (Metalúrgicos)', true, 'Obra Social', 'UOM', 500040, 'Nacional', ''),
  ('Vital Seguros de Salud', true, 'Prepaga', 'VITAL', 500958, 'Nacional', '')
ON CONFLICT (name) DO NOTHING;

-- D7: idempotente — en PROD "Swiss Medical Group" ya existe (is_active=true)
-- y el ON CONFLICT anterior no la toca; este UPDATE la desactiva ahí también.
UPDATE public.health_insurances SET is_active = false WHERE name = 'Swiss Medical Group'; -- D7 (cubre PROD, donde la fila preexiste activa)

-- D8: "Swiss Medical" hereda el rnos de la fila que reemplaza, sin pisar
-- un valor ya poblado.
UPDATE public.health_insurances SET rnos_code = 500901 WHERE name = 'Swiss Medical' AND rnos_code IS NULL; -- D8

COMMIT;
