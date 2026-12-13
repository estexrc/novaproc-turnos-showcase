-- =====================================================================
-- F-LOCATIONS.4b — Lugar principal explícito por clínica (D14).
-- =====================================================================
-- Insumo: docs/features/active/F-LOCATIONS.md §7 D14.
--
-- Motivo: el fallback vigente (Turnos.jsx D1 Camino B, Calendario.jsx modal
-- "Detalle de Cita") tomaba "el primer lugar activo" de listLocations()
-- (orden alfabético por name) — regla arbitraria: en smoke, un lugar SIN
-- dirección le ganó a uno CON dirección por orden alfabético. D14 lo
-- reemplaza por una decisión explícita del ADMIN/OWNER (`locations.is_default`).
--
-- Decisiones de esta tarjeta:
--   - Un lugar INACTIVO nunca puede ser el principal (CHECK). Consistente
--     con la filosofía F-BUG11 (desactivar no borra, pero un lugar
--     desactivado deja de ser una superficie elegible — mismo criterio que
--     "no seleccionable en selector/CRUD nuevos", casuística 9 de
--     F-LOCATIONS.md §4.3). Si se desactiva el lugar principal, el service
--     (src/lib/locations.js setLocationActive) limpia is_default en la
--     misma UPDATE — la clínica queda sin principal (NULL) hasta que un
--     ADMIN/OWNER marque otro; NO se auto-promueve ningún otro lugar (D1 ya
--     estableció "si no hay principal → NULL, no inventar otro criterio").
--   - Atomicidad de "cambiar el principal": RPC set_default_location(), no
--     dos UPDATEs sueltos desde el cliente. Mismo patrón que
--     guardar_agenda_medico (T-WRITE-INTEGRITY P1.1) y
--     desactivar_perfil/reactivar_perfil (F-BUG11): SECURITY INVOKER (la RLS
--     locations_manage sigue siendo la barrera de authz), single
--     transacción implícita de función ⇒ nunca hay una ventana donde el
--     índice único quede violado ni donde la clínica pierda su principal por
--     un fallo a mitad de camino de dos requests independientes.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Columna is_default
-- ---------------------------------------------------------------------
ALTER TABLE public.locations
  ADD COLUMN is_default boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.locations.is_default IS
  'Lugar principal de la clínica (F-LOCATIONS D14) — fuente del fallback '
  'cuando un turno/bloque no tiene lugar propio (reemplaza la regla '
  'arbitraria "primer lugar activo"). A lo sumo uno por clínica (índice '
  'único parcial locations_one_default_per_clinic); ninguno es un estado '
  'válido (fallback resuelve a NULL). Nunca true en un lugar is_active = '
  'false (CHECK locations_default_requires_active) — se limpia solo desde '
  'setLocationActive() al desactivar el principal, nunca se auto-promueve '
  'otro. Se cambia de forma atómica vía RPC set_default_location(), nunca '
  'con dos UPDATE sueltos desde el cliente.';

-- ---------------------------------------------------------------------
-- 2) Regla de negocio: un lugar inactivo nunca es el principal.
-- ---------------------------------------------------------------------
ALTER TABLE public.locations
  ADD CONSTRAINT locations_default_requires_active
  CHECK (is_active OR NOT is_default);

-- ---------------------------------------------------------------------
-- 3) A lo sumo un principal por clínica (cero es válido).
-- ---------------------------------------------------------------------
CREATE UNIQUE INDEX locations_one_default_per_clinic
  ON public.locations (clinic_id)
  WHERE is_default;

-- ---------------------------------------------------------------------
-- 4) Backfill idempotente (camino PROD, mismo criterio D11 que FLOC.1): en
--    cada clínica que todavía no tiene ningún lugar marcado como principal,
--    marca is_default = true en el lugar creado por el backfill de FLOC.1
--    (match l.name = c.name, l.is_active = true — nunca promueve un lugar
--    inactivo, ver constraint arriba).
--
--    Desambiguación determinística si el match no es unívoco (más de un
--    lugar activo con name = clinics.name en la misma clínica — p.ej. un
--    ADMIN creó después, vía la Card, un lugar homónimo): DISTINCT ON
--    (clinic_id) con ORDER BY created_at ASC, id ASC — gana el más antiguo
--    (el de FLOC.1, creado en esa misma migración, siempre precede
--    cronológicamente a cualquier lugar dado de alta después vía CRUD), y
--    ante empate exacto de created_at, el id menor (orden determinístico,
--    sin significado de negocio).
--
--    Clínicas donde NINGÚN lugar activo matchea por nombre (p.ej. el ADMIN
--    renombró vía "Editar" el lugar que creó FLOC.1, o el único match quedó
--    inactivo) quedan sin marca automática: estado válido a propósito — D14
--    acepta "sin principal" (el fallback resuelve a NULL, casuística
--    F-LOCATIONS.md §4.3 fila 14); un ADMIN/OWNER lo marca manualmente desde
--    la Card.
--
--    En db reset local este UPDATE corre sobre `clinics` vacía (D3.7, mismo
--    comportamiento que el backfill de FLOC.1) — la convergencia local la
--    aporta scripts/seed/01b-locations.mjs (fuera de esta migración).
-- ---------------------------------------------------------------------
WITH backfill_candidate AS (
  SELECT DISTINCT ON (l.clinic_id) l.id, l.clinic_id
  FROM public.locations l
  JOIN public.clinics c ON c.id = l.clinic_id AND c.name = l.name
  WHERE l.is_active = true
    AND NOT EXISTS (
      SELECT 1 FROM public.locations d
      WHERE d.clinic_id = l.clinic_id AND d.is_default = true
    )
  ORDER BY l.clinic_id, l.created_at ASC, l.id ASC
)
UPDATE public.locations l
SET is_default = true
FROM backfill_candidate bc
WHERE l.id = bc.id;

-- ---------------------------------------------------------------------
-- 5) RPC set_default_location — cambio atómico de principal. Molde
--    guardar_agenda_medico (SECURITY INVOKER, guard tenant↔recurso, clinic_id
--    derivado de get_staff_clinic_id() para la operación real; p_clinic_id
--    del payload se valida contra ese derivado — defensa en profundidad
--    equivalente al "doble .eq id/clinic_id" que usa el resto de
--    src/lib/locations.js para operaciones simples de una fila, acá
--    trasladado a una función porque el cambio de principal son DOS UPDATE
--    (limpiar el anterior + setear el nuevo) que deben ser una sola
--    transacción). No valida ni escribe nada si el lugar no existe, no
--    pertenece a la clínica del caller, o está inactivo (mismo criterio que
--    la constraint del punto 2).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_default_location(
  p_location_id uuid,
  p_clinic_id   uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_clinic uuid;
BEGIN
  v_clinic := public.get_staff_clinic_id();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'El usuario no pertenece a una clínica válida';
  END IF;

  IF p_clinic_id IS DISTINCT FROM v_clinic THEN
    RAISE EXCEPTION 'El lugar no pertenece a la clínica del usuario';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.locations
    WHERE id = p_location_id AND clinic_id = v_clinic AND is_active = true
  ) THEN
    RAISE EXCEPTION 'El lugar no existe, no pertenece a la clínica del usuario o está inactivo';
  END IF;

  -- Limpiar el principal anterior (si había) ANTES de setear el nuevo: el
  -- índice único parcial nunca ve dos filas con is_default = true a la vez.
  UPDATE public.locations
  SET is_default = false
  WHERE clinic_id = v_clinic AND is_default = true AND id <> p_location_id;

  UPDATE public.locations
  SET is_default = true
  WHERE id = p_location_id AND clinic_id = v_clinic;
END;
$function$;

COMMENT ON FUNCTION public.set_default_location(uuid, uuid) IS
  'F-LOCATIONS D14 (FLOC.4b): cambia el lugar principal de la clínica de '
  'forma atómica (limpia el anterior + setea el nuevo en una sola '
  'transacción de función) — nunca deja a la clínica con dos principales ni '
  'depende de que el cliente encadene dos UPDATE. SECURITY INVOKER: la RLS '
  'locations_manage (ADMIN/OWNER del mismo tenant) sigue siendo la barrera '
  'de authz; clinic_id real derivado de get_staff_clinic_id(), nunca del '
  'payload — p_clinic_id solo se usa para detectar un client-side bug '
  '(defensa en profundidad). Rechaza lugares inactivos (mismo criterio que '
  'la constraint locations_default_requires_active).';

COMMIT;
