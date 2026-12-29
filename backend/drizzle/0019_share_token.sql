CREATE TABLE IF NOT EXISTS "share_token" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "root_id" text NOT NULL,
  "file_path" text NOT NULL,
  "download_filename" text NOT NULL,
  "token" text NOT NULL,
  "created_by_user_id" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "access_count" integer NOT NULL DEFAULT 0,
  "last_accessed_at" timestamp with time zone
);
--> statement-breakpoint
-- Unique token: the public lookup path. base64url, 32 chars (~192 bits)
-- so collisions and brute-force are infeasible. UNIQUE rather than a
-- plain index because two valid shares with the same token is a bug.
CREATE UNIQUE INDEX IF NOT EXISTS "share_token_token_uniq"
  ON "share_token" ("token");
--> statement-breakpoint
-- The "shares I created" list pages by creator + creation time (newest
-- first). Composite leads on actor so the per-user list is a single
-- index scan; the trailing created_at handles ORDER BY.
CREATE INDEX IF NOT EXISTS "share_token_creator_created_idx"
  ON "share_token" ("created_by_user_id", "created_at" DESC);
--> statement-breakpoint
-- "Active shares on file X" — the share dialog reads this every time
-- it opens, so the lookup needs to be O(active rows on path), not
-- O(rows in table). Org-scoped because cross-org file_path collisions
-- are possible.
CREATE INDEX IF NOT EXISTS "share_token_org_path_idx"
  ON "share_token" ("organization_id", "file_path");
