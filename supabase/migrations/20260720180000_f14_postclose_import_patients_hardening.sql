-- =====================================================================
-- F14-postclose — Migración correctiva sobre import_patients (F14.2):
-- endurece el contrato "sin PHI más allá de dni y fila" para
-- rechazadas[].motivo, que hoy no se sostiene (AUDIT-F14-postclose.md,
-- hallazgos M1/m1). CREATE OR REPLACE sobre la misma firma
-- (uuid, jsonb) — no requiere DROP, la función original queda
-- reemplazada íntegra.
--
-- M1 (raíz): el EXCEPTION WHEN OTHERS del bloque de fila devolvía
-- SQLERRM crudo de Postgres en rechazadas[].motivo — texto libre sin
-- ninguna garantía de forma, que puede embeber el valor exacto de un
-- campo de la fila (confirmado por el propio smoke de F14.2, caso 5:
-- "invalid input syntax for type date: \"no-es-una-fecha\""). Ahora
-- devuelve un motivo estable ('error al procesar la fila') + número de
-- fila; el SQLERRM real solo se vuelca server-side vía RAISE WARNING.
--
-- M1 (cast de fecha_nacimiento): aislado en su propio sub-bloque
-- BEGIN/EXCEPTION — ante fallo, motivo estable ('fecha_nacimiento
-- inválida') en vez de dejar que lo capture el EXCEPTION genérico de
-- toda la fila (mismo problema de fondo que la raíz, caso más
-- frecuente en la práctica).
--
-- m1: guarda temprana contra dni NULL/vacío, antes del soft-duplicate-
-- check (`dni = NULL` en SQL nunca es true, así que sin esta guarda la
-- fila entraría siempre como "nueva" sin límite de repeticiones).
--
-- Ninguno de los dos caminos (M1/m1) es alcanzable vía el wizard
-- (F14.3) — el schema Zod client-side (src/schemas/importPaciente.js)
-- ya garantiza fecha_nacimiento con forma AAAA-MM-DD válida y dni
-- obligatorio con regex 7-8 dígitos antes de que la fila llegue al RPC.
-- El riesgo real es la invocación directa del RPC (cualquier
-- superadmin autenticado, sin pasar por el wizard ni por Zod) — pero el
-- criterio de diseño del propio feature doc (§4) es no confiar solo en
-- el cliente, mismo criterio que el resto del proyecto.
--
-- Resto de la función sin cambios de comportamiento respecto de
-- 20260720120000_f14_2_rpc_import_patients.sql: mismo gate
-- is_superadmin() primero, misma validación de clínica, mismo techo de
-- 1000 filas, mismo mapa de cobertura, mismo nhc server-side, mismos
-- warnings sin_match_cobertura/falta_numero_afiliado, mismo import
-- parcial fila-por-fila.
-- =====================================================================

BEGIN;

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
      v_dni := v_row->>'dni';

      -- m1 (F14-postclose): guarda temprana de forma, antes del
      -- soft-duplicate-check — `dni = NULL` en SQL nunca es true, así que sin
      -- esta guarda la fila entraría siempre como "nueva" sin límite de
      -- repeticiones si dni llegara NULL/vacío (solo alcanzable invocando el
      -- RPC directo con un payload arbitrario, no vía wizard).
      IF v_dni IS NULL OR v_dni = '' THEN
        v_rechazadas := v_rechazadas || jsonb_build_object('fila', v_fila, 'motivo', 'dni ausente');
        CONTINUE;
      END IF;

      v_full_name       := v_row->>'full_name';
      v_email           := nullif(v_row->>'email', '');
      v_telefono        := nullif(v_row->>'telefono', '');
      v_obra_social     := nullif(v_row->>'obra_social', '');
      v_numero_afiliado := nullif(v_row->>'numero_afiliado', '');

      -- M1 (F14-postclose): cast de fecha_nacimiento aislado en su propio
      -- sub-bloque — ante fallo, motivo estable sin PHI. Antes, el EXCEPTION
      -- WHEN OTHERS de toda la fila capturaba este fallo y devolvía el
      -- SQLERRM crudo de Postgres, que embebe el valor exacto que se intentó
      -- castear (`invalid input syntax for type date: "<valor>"`).
      BEGIN
        v_birth_date := (v_row->>'fecha_nacimiento')::date;
      EXCEPTION WHEN OTHERS THEN
        v_rechazadas := v_rechazadas || jsonb_build_object('fila', v_fila, 'motivo', 'fecha_nacimiento inválida');
        CONTINUE;
      END;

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
      -- M1 (F14-postclose, raíz): cualquier otro fallo de esta fila
      -- (constraint, etc.) tampoco debe devolver el SQLERRM crudo al
      -- cliente — puede filtrar datos de la fila. Motivo estable + número de
      -- fila en la respuesta; el detalle real solo a log server-side.
      RAISE WARNING 'import_patients: fila % rechazada — %', v_fila, SQLERRM;
      v_rechazadas := v_rechazadas || jsonb_build_object('fila', v_fila, 'motivo', 'error al procesar la fila');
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
  'F14.2 (D10) + F14-postclose (M1/m1): backend de la importación masiva de pacientes por CSV. '
  'Caller único: superadmin (gate is_superadmin(), D7 enmendada) desde el wizard de F14.3. '
  'p_clinic_id = clínica destino elegida en el wizard, nunca del CSV. p_rows = filasValidas '
  'de F14.1 (src/lib/csvImport.js), array de hasta 1000 filas. Por fila: guarda de forma dni '
  'ausente → rechazada estable (m1); soft-duplicate-check (dni, role=PACIENTE, clinic_id) → '
  'duplicada sin insertar (D3); resolución de obra_social contra health_insurances activas '
  '(is_active=true) por clave normalizada — trim, sin tildes/ñ, lower, espacios colapsados, con '
  'clave alterna sin calificador entre paréntesis (D15) — → health_insurance_id o NULL + warning '
  'sin_match_cobertura (D6), con match pero sin numero_afiliado → warning falta_numero_afiliado, '
  'la fila entra igual (D13); nhc server-side {INICIALES}-{DNI} (mismo formato que '
  'Pacientes.jsx); INSERT profiles+patients atómico por fila dentro de un bloque EXCEPTION '
  'propio — un fallo de fila no aborta el import (D4). Retorna jsonb { total, insertadas, '
  'duplicadas[], rechazadas[], warnings[] }, sin PHI más allá de dni y número de fila — '
  'incluido rechazadas[].motivo, que ahora es siempre un mensaje estable de vocabulario cerrado '
  '(''dni ausente'', ''fecha_nacimiento inválida'', ''error al procesar la fila''), nunca el '
  'SQLERRM crudo de Postgres (M1); el SQLERRM real solo se vuelca server-side vía RAISE WARNING.';

-- Permisos: mismo hardening que create_patient (FSECAUDIT4) — solo `authenticated`
-- puede invocarla; el gate real es is_superadmin() en el cuerpo de la función.
-- CREATE OR REPLACE preserva los grants existentes sobre la misma firma, pero se
-- reafirman acá para que la migración sea autocontenida y auditable por sí sola.
REVOKE EXECUTE ON FUNCTION public.import_patients(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.import_patients(uuid, jsonb) TO authenticated;

-- ── Post-guard (estilo del repo, reafirmado tras el CREATE OR REPLACE) ──
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'import_patients'
      AND p.prosecdef = true
  ) THEN
    RAISE EXCEPTION 'POST-GUARD F14-postclose: import_patients() ausente o no es SECURITY DEFINER';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'import_patients'
      AND p.proconfig IS NOT NULL
      AND EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%')
  ) THEN
    RAISE EXCEPTION 'POST-GUARD F14-postclose: import_patients() no tiene search_path pineado';
  END IF;
END;
$$;

COMMIT;
