-- Cloudflare for SaaS custom-hostname provisioning state for Notes publishing.
--
-- TXT verification still proves ownership to Filestor. These columns track the
-- provider-side hostname and certificate status so the UI only offers
-- https://<custom_domain>/<note> links once Cloudflare can actually route them.

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_cloudflare_hostname_id" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_cloudflare_status" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_cloudflare_ssl_status" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_cloudflare_ownership_record_name" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_cloudflare_ownership_record_value" text;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_cloudflare_last_checked_at" timestamptz;

ALTER TABLE "publish_profile"
  ADD COLUMN IF NOT EXISTS "custom_domain_cloudflare_error" text;
