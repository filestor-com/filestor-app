-- Better Auth's twoFactor plugin added a `verified` boolean to the
-- twoFactor schema between 1.5 and 1.6. The enable handler now writes
-- `verified: <bool>` on insert; without this column, the SQL fails and
-- the user sees "Request failed" in the MFA dialog. Default `true`
-- matches the plugin's schema definition (existing rows were created
-- by the older handler that always set up a verified TOTP).
ALTER TABLE "two_factor" ADD COLUMN IF NOT EXISTS "verified" boolean NOT NULL DEFAULT true;
