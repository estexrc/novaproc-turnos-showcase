-- =====================================================================
-- F14.2 — RPC import_patients: backend de la importación masiva de
-- pacientes vía CSV (D10). Único punto de entrada server-side para el
-- wizard de F14.3 (Panel SuperAdmin) — recibe la clínica destino
-- (elegida en el wizard, D7 enmendada — JAMÁS viene del CSV) + el array
-- de filas ya validadas por F14.1 (`filasValidas`, mismo shape) y hace
-- el trabajo pesado server-side: dedup contra pacientes existentes
-- (D3), resolución de obra social contra el catálogo (D6/D13) e import
-- parcial fila-por-fila con reporte estructurado (D4).
--
-- Molde de datos calcado de create_patient() (F01.4,
-- 20260522120000_create_rpcs_create_patient_staff_doctor.sql): mismo
-- INSERT profiles+patients, mismo soft-duplicate-check (dni, role =
-- 'PACIENTE', clinic_id) — Bug #5, mismo criterio SECURITY DEFINER con
-- search_path pineado a `public, pg_temp` (no `SET search_path = ''`:
-- esta función hace INSERT/SELECT sin calificar sobre varias tablas,
-- igual que create_patient/create_staff_member/create_doctor_record).
--
-- nhc: mismo formato {INICIALES}-{DNI} generado hoy client-side en
-- Pacientes.jsx (`getInitials(full_name)` = primera letra de cada
-- palabra de full_name, mayúscula, sin separador; dniClean = solo
-- dígitos). Acá se replica server-side vía regexp_split_to_array +
-- string_agg — el dni que llega de F14.1 ya viene normalizado a solo
-- dígitos (src/schemas/importPaciente.js), así que no hace falta
-- stripear puntos.
--
-- obra_social (D6/D13, matching enmendado D15): mapa clave-normalizada→id
-- de health_insurances cargado UNA SOLA VEZ por llamada (no por fila),
-- construido SOLO sobre filas is_active = true (D15 — smoke real detectó
-- que "AcaSalud", inactiva, no debe poder matchear nunca aunque comparta
-- rnos con "Avalian (ex ACA Salud)", que sí está activa). Clave de
-- normalización (helper _import_patients_normalize_cobertura, sin
-- extensiones de Postgres): trim + reemplazo de tildes/ñ vía translate()
-- + lower() + colapso de espacios múltiples. Cada fila activa aporta dos
-- claves al mapa: la del nombre completo normalizado, y — si el nombre
-- termina en un calificador entre paréntesis ("Avalian (ex ACA Salud)")
-- — una clave alterna sin ese sufijo ("avalian"), registrada solo si esa
-- clave no fue tomada ya por otra fila (un nombre completo real siempre
-- gana sobre una clave derivada). El valor obra_social de cada fila del
-- CSV se normaliza igual antes del lookup. Sigue sin haber matching
-- difuso — dos strings que normalizan distinto no matchean. Sin match →
-- NULL + warning sin_match_cobertura (fila entra igual). Con match y sin
-- numero_afiliado → warning falta_numero_afiliado (fila entra igual).
-- patients.obra_social (columna legacy) NUNCA se escribe.
--
-- Import parcial (D4): cada fila corre en su propio bloque
-- BEGIN/EXCEPTION — un fallo de INSERT en una fila no aborta la
-- función ni revierte las filas ya insertadas de esa misma llamada.
--
-- clinic_id SIEMPRE viene del parámetro p_clinic_id (elegido en el
-- wizard de SuperAdmin), nunca del CSV — invariante D7 enmendada.
-- =====================================================================

BEGIN;

-- D15: normalización de texto para el matching de cobertura, sin depender de
-- extensiones de Postgres (nada de unaccent/CREATE EXTENSION). Orden: trim →
-- translate() de tildes/ñ (ambos casos, se resuelve antes de lower() porque
-- lower() sobre caracteres no-ASCII depende del locale de la base — bajo
-- locale "C" no pliega mayúsculas acentuadas) → lower() (ya solo queda ASCII
-- puro, locale-independiente) → colapso de espacios múltiples internos.
-- IMMUTABLE + solo texto: sin acceso a tablas, apta para llamar por fila.
CREATE OR REPLACE FUNCTION public._import_patients_normalize_cobertura(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $normalize$
  SELECT nullif(
    regexp_replace(
      lower(
        translate(
          trim(coalesce(p_text, '')),
          'áéíóúüñÁÉÍÓÚÜÑ',
          'aeiouunAEIOUUN'
        )
      ),
      '\s+', ' ', 'g'
    ),
    ''
  );
$normalize$;

REVOKE EXECUTE ON FUNCTION public._import_patients_normalize_cobertura(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.import_patients(
  p_clinic_id uuid,
  p_rows      jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_row             jsonb;
  v_idx             integer := 0;
  v_fila            integer;
  v_dni             text;
  v_full_name       text;
  v_email           text;
  v_telefono        text;
  v_obra_social     text;
  v_numero_afiliado text;
  v_birth_date      date;
  v_hi_map          jsonb;
  v_hi_row          record;
  v_hi_key          text;
  v_hi_alt_key      text;
  v_hi_id           uuid;
  v_existing_id     uuid;
  v_new_id          uuid;
  v_nhc             text;
  v_total           integer;
  v_insertadas      integer := 0;
  v_duplicadas      jsonb := '[]'::jsonb;
  v_rechazadas      jsonb := '[]'::jsonb;
  v_warnings        jsonb := '[]'::jsonb;
BEGIN
  -- 1. Gate: solo superadmin (D7 enmendada / D10).
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'No autorizado: se requiere rol superadmin.';
  END IF;

  -- 2. Clínica destino: debe existir. Nunca se infiere del CSV.
  IF p_clinic_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM clinics WHERE id = p_clinic_id
  ) THEN
    RAISE EXCEPTION 'Datos inválidos: la clínica destino no existe.';
  END IF;

  -- 3. Límite de volumen (D8: cientos de filas por archivo; 1000 es el techo duro).
  v_total := jsonb_array_length(p_rows);
  IF v_total > 1000 THEN
    RAISE EXCEPTION 'Import rechazado: máximo 1000 filas por archivo (recibidas %).', v_total;
  END IF;

  -- 4. Mapa clave-normalizada→id de health_insurances ACTIVAS, cargado una sola
  -- vez (D6/D15). ORDER BY name para que la resolución de colisiones de clave
  -- alterna sea determinística entre corridas.
  v_hi_map := '{}'::jsonb;
  FOR v_hi_row IN
    SELECT id, name FROM health_insurances WHERE is_active = true ORDER BY name
  LOOP
    v_hi_key := public._import_patients_normalize_cobertura(v_hi_row.name);
    IF v_hi_key IS NOT NULL THEN
      -- El nombre completo siempre gana: se pisa incondicionalmente aunque
      -- una fila anterior ya hubiera reclamado esta clave como "alterna".
      v_hi_map := jsonb_set(v_hi_map, ARRAY[v_hi_key], to_jsonb(v_hi_row.id::text));
    END IF;

    -- Clave alterna: nombre sin el calificador entre paréntesis final
    -- ("Avalian (ex ACA Salud)" → "avalian"). Solo se registra si esa clave
    -- todavía no existe en el mapa (ni como nombre completo de otra fila, ni
    -- como alterna de una fila previa en el ORDER BY name).
    v_hi_alt_key := public._import_patients_normalize_cobertura(
      regexp_replace(v_hi_row.name, '\s*\([^)]*\)\s*$', '')
    );
    IF v_hi_alt_key IS NOT NULL AND v_hi_alt_key <> v_hi_key AND NOT (v_hi_map ? v_hi_alt_key) THEN
      v_hi_map := jsonb_set(v_hi_map, ARRAY[v_hi_alt_key], to_jsonb(v_hi_row.id::text));
    END IF;
  END LOOP;

  -- 5. Loop fila por fila — cada iteración es su propia transacción lógica (D4: import parcial).
  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_idx := v_idx + 1;

    -- Resolver el número de fila del CSV original de forma defensiva: si el
    -- payload no lo trae o no castea, cae a la posición del array (no debería
    -- pasar nunca — F14.1 siempre lo agrega — pero el reporte no puede quedar sin "fila").
    BEGIN
      v_fila := (v_row->>'fila')::integer;
    EXCEPTION WHEN OTHERS THEN
      v_fila := v_idx;
    END;

    BEGIN
      v_dni             := v_row->>'dni';
      v_full_name       := v_row->>'full_name';
      v_email           := nullif(v_row->>'email', '');
      v_telefono        := nullif(v_row->>'telefono', '');
      v_obra_social     := nullif(v_row->>'obra_social', '');
      v_numero_afiliado := nullif(v_row->>'numero_afiliado', '');
      v_birth_date      := (v_row->>'fecha_nacimiento')::date;

      -- 5a. Soft-duplicate-check (D3) — mismo patrón que create_patient (Bug #5:
      -- el filtro role = 'PACIENTE' es crítico, un admin con el mismo DNI no debe colisionar).
      SELECT id INTO v_existing_id
      FROM profiles
      WHERE dni = v_dni AND role = 'PACIENTE' AND clinic_id = p_clinic_id;

      IF v_existing_id IS NOT NULL THEN
        v_duplicadas := v_duplicadas || jsonb_build_object('fila', v_fila, 'dni', v_dni);
        CONTINUE;
      END IF;

      -- 5b. Resolución de cobertura (D6/D13/D15): solo si vino obra_social en la
      -- fila. Se normaliza el valor del CSV con la misma función que construyó
      -- las claves del mapa (trim + sin tildes/ñ + lower + espacios colapsados).
      v_hi_id := NULL;
      IF v_obra_social IS NOT NULL THEN
        v_hi_id := nullif(v_hi_map->>public._import_patients_normalize_cobertura(v_obra_social), '')::uuid;
        IF v_hi_id IS NULL THEN
          v_warnings := v_warnings || jsonb_build_object('fila', v_fila, 'tipo', 'sin_match_cobertura');
        ELSIF v_numero_afiliado IS NULL THEN
          v_warnings := v_warnings || jsonb_build_object('fila', v_fila, 'tipo', 'falta_numero_afiliado');
        END IF;
      END IF;

      -- 5c. nhc server-side, mismo formato {INICIALES}-{DNI} que Pacientes.jsx (getInitials + dniClean).
      v_new_id := gen_random_uuid();
      v_nhc := (
        SELECT string_agg(upper(left(word, 1)), '')
        FROM unnest(regexp_split_to_array(trim(v_full_name), '\s+')) AS word
        WHERE word <> ''
      ) || '-' || v_dni;

      -- role se fuerza a 'PACIENTE'; user_id queda NULL (se vincula en el VerificationGate,
      -- mismo criterio que create_patient — el paciente importado queda solo como ficha, D5).
      INSERT INTO profiles (
        id, user_id, role, clinic_id, full_name, dni, birth_date, phone, email, health_insurance_id
      ) VALUES (
        v_new_id, NULL, 'PACIENTE', p_clinic_id, v_full_name, v_dni, v_birth_date, v_telefono, v_email, v_hi_id
      );

      -- patients.obra_social (legacy) nunca se escribe — D13.
      INSERT INTO patients (
        id, clinic_id, numero_afiliado, nhc
      ) VALUES (
        v_new_id, p_clinic_id, v_numero_afiliado, v_nhc
      );

      v_insertadas := v_insertadas + 1;

    EXCEPTION WHEN OTHERS THEN
      -- Cualquier fallo de esta fila (constraint, cast, etc.) no aborta el import (D4).
      v_rechazadas := v_rechazadas || jsonb_build_object('fila', v_fila, 'motivo', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'total',       v_total,
    'insertadas',  v_insertadas,
    'duplicadas',  v_duplicadas,
    'rechazadas',  v_rechazadas,
    'warnings',    v_warnings
  );
END;
$function$;

COMMENT ON FUNCTION public.import_patients(uuid, jsonb) IS
  'F14.2 (D10): backend de la importación masiva de pacientes por CSV. '
  'Caller único: superadmin (gate is_superadmin(), D7 enmendada) desde el wizard de F14.3. '
  'p_clinic_id = clínica destino elegida en el wizard, nunca del CSV. p_rows = filasValidas '
  'de F14.1 (src/lib/csvImport.js), array de hasta 1000 filas. Por fila: soft-duplicate-check '
  '(dni, role=PACIENTE, clinic_id) → duplicada sin insertar (D3); resolución de obra_social '
  'contra health_insurances activas (is_active=true) por clave normalizada — trim, sin '
  'tildes/ñ, lower, espacios colapsados, con clave alterna sin calificador entre paréntesis '
  '(D15) — → health_insurance_id o NULL + warning sin_match_cobertura (D6), con match pero '
  'sin numero_afiliado → warning '
  'falta_numero_afiliado, la fila entra igual (D13); nhc server-side {INICIALES}-{DNI} '
  '(mismo formato que Pacientes.jsx); INSERT profiles+patients atómico por fila dentro de un '
  'bloque EXCEPTION propio — un fallo de fila no aborta el import (D4). Retorna jsonb '
  '{ total, insertadas, duplicadas[], rechazadas[], warnings[] }, sin PHI más allá de dni y '
  'número de fila.';

-- Permisos: mismo hardening que create_patient (FSECAUDIT4) — solo `authenticated`
-- puede invocarla; el gate real es is_superadmin() en el cuerpo de la función.
REVOKE EXECUTE ON FUNCTION public.import_patients(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.import_patients(uuid, jsonb) TO authenticated;

-- ── Post-guard (estilo del repo): existe, es SECURITY DEFINER y con search_path pineado ──
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'import_patients'
      AND p.prosecdef = true
  ) THEN
    RAISE EXCEPTION 'POST-GUARD F14.2: import_patients() ausente o no es SECURITY DEFINER';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'import_patients'
      AND p.proconfig IS NOT NULL
      AND EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%')
  ) THEN
    RAISE EXCEPTION 'POST-GUARD F14.2: import_patients() no tiene search_path pineado';
  END IF;
END;
$$;

COMMIT;
