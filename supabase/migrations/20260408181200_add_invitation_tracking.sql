-- Agregar columna para rastrear el envío de invitaciones
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS invitation_sent_at TIMESTAMPTZ;

-- Comentario para claridad administrativa
COMMENT ON COLUMN public.profiles.invitation_sent_at IS 'Fecha y hora de la última invitación de acceso al portal enviada.';
