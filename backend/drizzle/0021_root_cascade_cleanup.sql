-- When a storage root is removed, ALL db references to its id should be
-- wiped. Previously only `group_acl` had an `ON DELETE CASCADE` FK to
-- `root`; `search_index`, `search_index_meta`, and `share_token` had
-- their `root_id` declared as a Drizzle .references() but no actual FK
-- constraint reached Postgres, so deleting a root left those rows
-- orphaned (root_id pointing at nothing).
--
-- This migration:
--   1. Cleans up pre-existing orphan rows (FK ADD fails otherwise).
--   2. Adds ON DELETE CASCADE FKs so future root deletes wipe everything
--      atomically at the DB layer.

DELETE FROM "search_index"
WHERE "root_id" NOT IN (SELECT "id" FROM "root");
--> statement-breakpoint

DELETE FROM "search_index_meta"
WHERE "root_id" NOT IN (SELECT "id" FROM "root");
--> statement-breakpoint

DELETE FROM "share_token"
WHERE "root_id" NOT IN (SELECT "id" FROM "root");
--> statement-breakpoint

ALTER TABLE "search_index"
  ADD CONSTRAINT "search_index_root_id_fkey"
  FOREIGN KEY ("root_id") REFERENCES "root"("id") ON DELETE CASCADE;
--> statement-breakpoint

ALTER TABLE "search_index_meta"
  ADD CONSTRAINT "search_index_meta_root_id_fkey"
  FOREIGN KEY ("root_id") REFERENCES "root"("id") ON DELETE CASCADE;
--> statement-breakpoint

ALTER TABLE "share_token"
  ADD CONSTRAINT "share_token_root_id_fkey"
  FOREIGN KEY ("root_id") REFERENCES "root"("id") ON DELETE CASCADE;
