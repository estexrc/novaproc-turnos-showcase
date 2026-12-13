-- =====================================================================
-- 20260313200110 — Add shift_duration to public.doctors
-- =====================================================================
-- Reescritura post-hoc (FDE.10, F-DRIFT-EXTENDED, 2026-06-04).
--
-- Estado original: archivo vacío. La columna shift_duration fue agregada
-- manualmente (fuera del flujo de migrations) en su momento, dejando
-- esta migration como ghost: registrada en supabase_migrations.schema_migrations
-- pero sin DDL real.
--
-- Esta reescritura introduce el DDL idempotente que reproduce el estado
-- actual de la columna en producción, para que un `supabase db reset`
-- futuro pueda reconstruir el schema desde cero correctamente.
--
-- El `supabase migration repair` correspondiente (stmt_count=null →
-- valor correcto en metadata) se ejecuta en FDE.6/.7 (apply).
--
-- Referencias:
--   - docs/features/F-DRIFT-EXTENDED/audit/FDE1-audit-report.md (sección e)
--   - docs/audits/2026-06-04_FRLS01-ghost-migration.md (antecedente)
--   - .claude/context/migrations-md.md (workflow correcto)
-- =====================================================================

ALTER TABLE public.doctors
  ADD COLUMN IF NOT EXISTS shift_duration integer DEFAULT 30;
