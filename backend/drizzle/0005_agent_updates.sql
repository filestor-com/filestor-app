ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "current_version" text;
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "current_os" text;
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "current_arch" text;
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "update_channel" text NOT NULL DEFAULT 'stable';
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "auto_update" text NOT NULL DEFAULT 'true';
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "last_update_check_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "last_update_applied_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_release" (
  "id" text PRIMARY KEY NOT NULL,
  "version" text NOT NULL,
  "channel" text NOT NULL DEFAULT 'stable',
  "os" text NOT NULL,
  "arch" text NOT NULL,
  "url" text NOT NULL,
  "sha256" text NOT NULL,
  "ed25519_signature" text NOT NULL,
  "mandatory" text NOT NULL DEFAULT 'false',
  "release_notes" text,
  "published_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_release_lookup_idx" ON "agent_release" ("channel", "os", "arch");
