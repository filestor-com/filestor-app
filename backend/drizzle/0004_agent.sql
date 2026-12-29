CREATE TABLE IF NOT EXISTS "agent" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id"),
  "name" text NOT NULL,
  "enroll_secret_hash" text,
  "agent_secret_hash" text,
  "last_seen_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_organization_id_idx" ON "agent" ("organization_id");
--> statement-breakpoint
ALTER TABLE "root" ADD COLUMN IF NOT EXISTS "agent_id" text;
--> statement-breakpoint
ALTER TABLE "root" ADD COLUMN IF NOT EXISTS "agent_root_path" text;
