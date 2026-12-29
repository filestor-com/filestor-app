-- Drop existing PK and re-create with `path` included so multiple ACLs per
-- (group, root) can coexist (one per distinct folder inside the root).
ALTER TABLE "group_acl" ADD COLUMN IF NOT EXISTS "path" text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "group_acl" DROP CONSTRAINT IF EXISTS "group_acl_pkey";
--> statement-breakpoint
ALTER TABLE "group_acl" ADD CONSTRAINT "group_acl_pkey" PRIMARY KEY ("group_id", "root_id", "path");
