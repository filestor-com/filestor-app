-- Per-user custom-domain check budget (docs/design/api-token-publishing-domain.md
-- decision 3a). Journal index 48, after K/1b's 0047. A new table only: reads
-- and rewrites no existing row. One fixed-window row per user, charged
-- atomically by an INSERT ... ON CONFLICT DO UPDATE on the primary's clock
-- before verify or refresh makes a DNS or provider call. No user FK, so a
-- charge never locks an identity parent; expired rows are swept by later
-- charges through the window index.
CREATE TABLE "custom_domain_check_budget" (
	"user_id" text PRIMARY KEY NOT NULL,
	"used" integer NOT NULL,
	"window_ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "custom_domain_check_budget_user_valid" CHECK (char_length("custom_domain_check_budget"."user_id") BETWEEN 1 AND 128),
	CONSTRAINT "custom_domain_check_budget_used_valid" CHECK ("custom_domain_check_budget"."used" BETWEEN 1 AND 100),
	CONSTRAINT "custom_domain_check_budget_window_valid" CHECK (isfinite("custom_domain_check_budget"."window_ends_at"))
);
--> statement-breakpoint
CREATE INDEX "custom_domain_check_budget_window_idx" ON "custom_domain_check_budget" USING btree ("window_ends_at","user_id");
