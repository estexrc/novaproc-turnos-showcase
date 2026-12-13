-- =====================================================
-- Migración reconstruida desde producción el 2026-05-25.
-- Razón: supabase db pull falló (mismatch de historial).
-- El SQL fue inferido vía inspección MCP del estado real
-- en producción. Efectos verificados, sin colisión con F01.
-- Origen: hardening de seguridad aplicado el 2026-05-20.
-- =====================================================
--
-- Agrega SET search_path = '' a todas las funciones SECURITY DEFINER
-- del schema public, protegiéndolas contra ataques de search_path
-- injection. Idempotente: ALTER FUNCTION SET no falla si ya está seteado.

ALTER FUNCTION public.get_my_clinic_id()                                                    SET search_path = '';
ALTER FUNCTION public.get_my_role()                                                         SET search_path = '';
ALTER FUNCTION public.get_user_role()                                                       SET search_path = '';
ALTER FUNCTION public.handle_audit_log()                                                    SET search_path = '';
ALTER FUNCTION public.handle_new_user()                                                     SET search_path = '';
ALTER FUNCTION public.has_admin_role()                                                      SET search_path = '';
ALTER FUNCTION public.has_clinical_role()                                                   SET search_path = '';
ALTER FUNCTION public.insert_audit_log(uuid, text, text, uuid, jsonb)                      SET search_path = '';
ALTER FUNCTION public.is_consultation_author(uuid)                                          SET search_path = '';
ALTER FUNCTION public.is_superadmin()                                                       SET search_path = '';
ALTER FUNCTION public.verificar_identidad_paciente(text)                                    SET search_path = '';
