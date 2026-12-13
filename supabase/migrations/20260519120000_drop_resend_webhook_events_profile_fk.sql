-- Drop FK constraint resend_webhook_events.profile_id → profiles.id
-- Razón: tabla de auditoría inmutable. Debe registrar eventos aunque
-- el perfil referenciado haya sido eliminado posteriormente. El FK
-- causaba HTTP 500 en el webhook (código 23503) cuando un email se
-- entregaba después de que el paciente fuera borrado de profiles.
-- La columna profile_id se mantiene como uuid plano sin constraint.

ALTER TABLE resend_webhook_events
  DROP CONSTRAINT IF EXISTS resend_webhook_events_profile_id_fkey;
