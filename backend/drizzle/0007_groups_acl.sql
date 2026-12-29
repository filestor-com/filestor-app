CREATE TABLE IF NOT EXISTS "group" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization"("id"),
  "name" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_organization_id_idx" ON "group" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "group_member" (
  "group_id" text NOT NULL REFERENCES "group"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone NOT NULL,
  PRIMARY KEY ("group_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_member_user_idx" ON "group_member" ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "group_acl" (
  "group_id" text NOT NULL REFERENCES "group"("id") ON DELETE CASCADE,
  "root_id" text NOT NULL REFERENCES "root"("id") ON DELETE CASCADE,
  "permission" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  PRIMARY KEY ("group_id", "root_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_acl_root_idx" ON "group_acl" ("root_id");
