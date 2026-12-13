-- F-SEC-AUDIT.4 / BAJO-4 — origen F-BUG9 audit 4a
-- Revoca EXECUTE residual de PUBLIC/anon sobre create_patient(jsonb, jsonb).
-- Es SECURITY DEFINER y se auto-protege (auth.uid() + rol), pero conservaba el
-- EXECUTE default a PUBLIC/anon que escapó al hardening de 20260520190211.
-- Alinea su proacl con las otras SECURITY DEFINER ya endurecidas:
-- deja {authenticated, service_role}. NO se toca el cuerpo de la función.
-- service_role conserva EXECUTE (no se toca). Caller productivo: Pacientes.jsx
-- (singleton authenticated).
-- REVOKE es idempotente: emite WARNING si el privilegio ya no existe, sin error.

REVOKE EXECUTE ON FUNCTION public.create_patient(jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_patient(jsonb, jsonb)
  TO authenticated;
