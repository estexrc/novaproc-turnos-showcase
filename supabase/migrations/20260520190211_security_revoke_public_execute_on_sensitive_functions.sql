-- =====================================================
-- Migración reconstruida desde producción el 2026-05-25.
-- Razón: supabase db pull falló (mismatch de historial).
-- El SQL fue inferido vía inspección MCP del estado real
-- en producción. Efectos verificados, sin colisión con F01.
-- Origen: hardening de seguridad aplicado el 2026-05-20.
-- =====================================================
--
-- Revoca EXECUTE desde todos los roles externos en funciones trigger
-- que nunca deben llamarse directamente (solo vía event trigger interno).
-- REVOKE es idempotente: emite WARNING si el privilegio ya no existe, sin error.

REVOKE EXECUTE ON FUNCTION public.handle_new_user()  FROM PUBLIC, authenticated, anon;
REVOKE EXECUTE ON FUNCTION public.handle_audit_log() FROM PUBLIC, authenticated, anon;
