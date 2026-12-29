-- Better Auth 1.6.22 added account-level MFA failure accounting. Both
-- fields are adapter-managed: failures increment atomically across TOTP and
-- backup-code challenges, successful verification resets the counter, and
-- locked_until enforces the temporary lockout window.
ALTER TABLE "two_factor"
  ADD COLUMN IF NOT EXISTS "failed_verification_count" integer NOT NULL DEFAULT 0;

ALTER TABLE "two_factor"
  ADD COLUMN IF NOT EXISTS "locked_until" timestamp with time zone;
