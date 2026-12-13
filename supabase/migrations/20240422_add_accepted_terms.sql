-- Migration: Add accepted_terms to profiles
-- Description: Adds a boolean column to track terms & conditions acceptance.
-- Status: Required for NovaProc SaaS Compliance

ALTER TABLE profiles 
ADD COLUMN IF NOT EXISTS accepted_terms BOOLEAN DEFAULT FALSE;

-- Force update for superadmin for testing if needed
-- UPDATE profiles SET accepted_terms = true WHERE role = 'superadmin';
