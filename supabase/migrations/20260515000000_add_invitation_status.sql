-- Phase 7, Step 2: invitation_status tracking + resend webhook idempotency

-- A) invitation_status column on profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS invitation_status text NOT NULL DEFAULT 'pending'
  CHECK (invitation_status IN ('pending','sent','delivered','bounced','complained','failed'));

-- Partial index: only problematic states queried from admin UI
CREATE INDEX IF NOT EXISTS idx_profiles_invitation_status ON public.profiles(invitation_status)
  WHERE invitation_status IN ('bounced','complained','failed');

-- B) Webhook event dedup/audit table
CREATE TABLE IF NOT EXISTS public.resend_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  email text NOT NULL,
  flow text,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  raw_payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_resend_webhook_events_email ON public.resend_webhook_events(email);
CREATE INDEX IF NOT EXISTS idx_resend_webhook_events_received_at ON public.resend_webhook_events(received_at DESC);

-- C) RLS on resend_webhook_events
ALTER TABLE public.resend_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "resend_webhook_events_select_superadmin" ON public.resend_webhook_events;
CREATE POLICY "resend_webhook_events_select_superadmin" ON public.resend_webhook_events
  FOR SELECT TO authenticated
  USING (is_superadmin());

-- Inserts come from Edge Function via service_role (bypasses RLS)
DROP POLICY IF EXISTS "resend_webhook_events_block_writes" ON public.resend_webhook_events;
CREATE POLICY "resend_webhook_events_block_writes" ON public.resend_webhook_events
  FOR ALL TO authenticated
  USING (false) WITH CHECK (false);

-- D) Helper: lifecycle ordering guard for status transitions
CREATE OR REPLACE FUNCTION public.is_invitation_status_upgrade(
  current_status text,
  new_status text
) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN current_status IN ('bounced','complained','failed') THEN false
    WHEN current_status = new_status THEN false
    WHEN current_status = 'pending' AND new_status IN ('sent','delivered','bounced','complained','failed') THEN true
    WHEN current_status = 'sent'    AND new_status IN ('delivered','bounced','complained','failed') THEN true
    WHEN current_status = 'delivered' AND new_status IN ('bounced','complained','failed') THEN true
    ELSE false
  END;
$$;

COMMENT ON FUNCTION public.is_invitation_status_upgrade IS
  'Returns true if new_status is a valid forward transition from current_status. Used by resend-webhook Edge Function to prevent status downgrades and ensure idempotency.';
