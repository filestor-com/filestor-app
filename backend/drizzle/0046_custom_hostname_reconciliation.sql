-- Custom-hostname reconciliation (docs/design/publishing-custom-hostname-reconciliation.md
-- section 6.1, decisions R10 and R21). Journal index 46, after K/1a's 0045.
-- Reads and rewrites no existing row. The report sweep's classification
-- ledger: one row per provider object a cycle classified, namespaced by the
-- target fingerprint; rows retire only through the bounded retirement queue in
-- app_settings. The class index matches the emit phase's keyset order (the
-- count phase reads it as an index-only scan). The partial stored-ID index
-- backs the claims lookups (leading column) and the dangling keyset (both
-- columns); publish_profile has one row per publishing user, so a plain
-- CREATE INDEX is acceptable.
CREATE TABLE "custom_hostname_sweep_object" (
	"target" text NOT NULL,
	"cycle_id" bigint NOT NULL,
	"object_id" text NOT NULL,
	"hostname" text NOT NULL,
	"classification" text NOT NULL,
	"provider_created_at" timestamp with time zone,
	"metadata_user_id" text,
	"classified_at" timestamp with time zone NOT NULL,
	CONSTRAINT "custom_hostname_sweep_object_pk" PRIMARY KEY("target","cycle_id","object_id"),
	CONSTRAINT "custom_hostname_sweep_object_class_valid" CHECK ("custom_hostname_sweep_object"."classification" IN ('young', 'unowned', 'claimed', 'orphan_candidate', 'unclassified', 'gone'))
);
--> statement-breakpoint
CREATE INDEX "custom_hostname_sweep_object_class_idx" ON "custom_hostname_sweep_object" USING btree ("target","cycle_id","classification","object_id");
--> statement-breakpoint
CREATE INDEX "publish_profile_cf_hostname_id_idx" ON "publish_profile" USING btree ("custom_domain_cloudflare_hostname_id","user_id") WHERE "publish_profile"."custom_domain_cloudflare_hostname_id" IS NOT NULL;
