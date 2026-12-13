-- =====================================================
-- Migración reconstruida desde producción el 2026-05-25.
-- Razón: supabase db pull falló (mismatch de historial).
-- El SQL fue inferido vía inspección MCP del estado real
-- en producción. Efectos verificados, sin colisión con F01.
-- Origen: hardening de seguridad aplicado el 2026-05-20.
-- =====================================================
--
-- Revoca grants explícitos de EXECUTE al rol anon en funciones que solo
-- deben ser accesibles para usuarios autenticados. El rol authenticated
-- conserva su grant. REVOKE es idempotente.

REVOKE EXECUTE ON FUNCTION public.get_user_role()                FROM anon;
REVOKE EXECUTE ON FUNCTION public.has_admin_role()               FROM anon;
REVOKE EXECUTE ON FUNCTION public.has_clinical_role()            FROM anon;
REVOKE EXECUTE ON FUNCTION public.is_consultation_author(uuid)   FROM anon;
