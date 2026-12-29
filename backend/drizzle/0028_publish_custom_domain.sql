-- Optional verified custom domains for Notes publishing.
--
-- Domains are stored on the per-user publish_profile row. A custom domain is
-- only used for generated URLs and public host resolution after the owner
-- proves control by publishing a DNS TXT record containing the verification
-- token.

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_verification_token" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_verified_at" timestamptz;

-- Allow many pending claims for the same hostname, but only one verified
-- owner. This avoids domain squatting before DNS proof is completed.
CREATE UNIQUE INDEX IF NOT EXISTS "publish_profile_custom_domain_uniq"
  ON "publish_profile" USING btree ("custom_domain")
  WHERE "custom_domain" IS NOT NULL AND "custom_domain_verified_at" IS NOT NULL;
