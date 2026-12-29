ALTER TABLE "root" ADD COLUMN "provider" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "root" ADD COLUMN "r2_bucket" text;--> statement-breakpoint
ALTER TABLE "root" ADD COLUMN "r2_endpoint" text;--> statement-breakpoint
ALTER TABLE "root" ADD COLUMN "r2_access_key_id" text;--> statement-breakpoint
ALTER TABLE "root" ADD COLUMN "r2_secret_access_key" text;--> statement-breakpoint
ALTER TABLE "root" ADD COLUMN "r2_prefix" text;
