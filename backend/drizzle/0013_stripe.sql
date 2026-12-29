-- Stripe billing columns on `organization`. Billing is per-org (matches how
-- the `plan` is already stored in metadata) and tied to the org's Stripe
-- customer. Most installations leave these NULL until the workspace owner
-- runs through checkout — orgs created before Stripe was enabled, dev orgs,
-- and the `AUTH_ENABLED=false` seeded local org all stay unsubscribed.
ALTER TABLE "organization" ADD COLUMN IF NOT EXISTS "stripe_customer_id" text;
--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN IF NOT EXISTS "stripe_subscription_id" text;
--> statement-breakpoint
-- Mirrors Stripe's `Subscription.status` enum: incomplete, incomplete_expired,
-- trialing, active, past_due, canceled, unpaid, paused. Kept as text so a
-- newer Stripe-introduced status doesn't break inserts from the webhook.
ALTER TABLE "organization" ADD COLUMN IF NOT EXISTS "subscription_status" text;
--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN IF NOT EXISTS "current_period_end" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "organization_stripe_customer_id_idx" ON "organization" ("stripe_customer_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "organization_stripe_subscription_id_idx" ON "organization" ("stripe_subscription_id");
