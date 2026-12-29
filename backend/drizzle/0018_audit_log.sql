CREATE TABLE IF NOT EXISTS "audit_log" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "actor_user_id" text,
  "actor_role" text,
  "action" text NOT NULL,
  "target_type" text,
  "target_id" text,
  "metadata" jsonb,
  "ip_address" text,
  "user_agent" text,
  "created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- Owners/admins query their org's events by recency with optional filters.
-- The (org, created_at desc) composite serves the default page (no filter)
-- and is the leading index for filtered scans too. Separate index on
-- action lets actor/action filters use a bitmap-AND with the org+date scan.
CREATE INDEX IF NOT EXISTS "audit_log_org_created_idx"
  ON "audit_log" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_org_actor_idx"
  ON "audit_log" ("organization_id", "actor_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_org_action_idx"
  ON "audit_log" ("organization_id", "action");
--> statement-breakpoint
-- Used by the retention pruner: DELETE WHERE created_at < now() - interval.
-- The org+created index above can serve this too, but a single-column index
-- on created_at gives a cheaper full-table sweep when the pruner runs.
CREATE INDEX IF NOT EXISTS "audit_log_created_at_idx"
  ON "audit_log" ("created_at");
--> statement-breakpoint
-- Platform-wide settings (currently just audit retention). Single-row
-- table indexed by name; app_admin updates via PATCH /api/admin/audit-settings.
CREATE TABLE IF NOT EXISTS "app_settings" (
  "name" text PRIMARY KEY NOT NULL,
  "value" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "updated_by_user_id" text
);
