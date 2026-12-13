-- =====================================================
-- Migración reconstruida desde producción el 2026-05-25.
-- Razón: supabase db pull falló (mismatch de historial).
-- El SQL fue inferido vía inspección MCP del estado real
-- en producción. Efectos verificados, sin colisión con F01.
-- Origen: hardening de seguridad aplicado el 2026-05-20.
-- =====================================================
--
-- Segundo pass de revocación de grants directos a anon. Cubre
-- insert_audit_log, que tenía un grant explícito a anon no alcanzado
-- por la migración anterior. REVOKE es idempotente.

REVOKE EXECUTE ON FUNCTION public.insert_audit_log(uuid, text, text, uuid, jsonb) FROM anon;
