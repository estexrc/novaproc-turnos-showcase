-- =====================================================================
-- FDE_05 — Extensions reconciliation
-- =====================================================================
-- Reconcilia 3 extensiones con drift entre local y remote (audit FDE.1):
--
--   pg_net (solo local): drop. Alinear con decisión de remote
--     (dropeada intencionalmente por Esti, ver feature doc §7).
--
--   pg_graphql (solo local): SIN ACCIÓN TÉCNICA. Es default de la
--     imagen Docker de Supabase local, sin uso productivo en código
--     (verificado con grep en src/ y supabase/ durante FDE.1).
--     Divergencia consciente. Documentada aquí como decisión.
--
--   pg_cron (solo remote) + job 'limpiar-turnos-ausentes':
--     Formalizar extensión y job en migration. Aplicar a ambos lados
--     para simetría dev/prod. Sin esto, devs en local nunca ven
--     turnos pasar a FALTÓ automáticamente — asimetría operativa.
--
-- Job 'limpiar-turnos-ausentes': marca turnos CONFIRMADOS como FALTÓ
-- si pasaron 60+ minutos sin acción manual. Frecuencia: cada 30 min.
--
-- Idempotente:
--   - DROP EXTENSION IF EXISTS para pg_net
--   - CREATE EXTENSION IF NOT EXISTS para pg_cron
--   - unschedule previo + schedule nuevo para el job
-- =====================================================================

-- ---------------------------------------------------------------------
-- pg_net: drop en local (no-op en remote, ya no está)
-- ---------------------------------------------------------------------
DROP EXTENSION IF EXISTS pg_net;

-- ---------------------------------------------------------------------
-- pg_cron: instalar extensión (no-op en remote, ya instalada)
-- ---------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- ---------------------------------------------------------------------
-- Job 'limpiar-turnos-ausentes': formalizar + idempotente
-- ---------------------------------------------------------------------
DO $migration$
BEGIN
  -- Si el job ya existe, lo dropeamos antes de recrear (idempotencia).
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'limpiar-turnos-ausentes') THEN
    PERFORM cron.unschedule('limpiar-turnos-ausentes');
  END IF;

  PERFORM cron.schedule(
    'limpiar-turnos-ausentes',
    '*/30 * * * *',
    $cmd$
      UPDATE public.appointments
      SET status = 'FALTÓ'
      WHERE status = 'CONFIRMADO'
      AND (appointment_date + start_time) <= ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires') - interval '60 minutes');
    $cmd$
  );
END
$migration$;
