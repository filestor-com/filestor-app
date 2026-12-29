-- S1l-1 (docs/design/board-storage-sqlite-r2.md section 15.7): there are no
-- Postgres boards to move into a root, so the move and its columns go.
ALTER TABLE "board" DROP COLUMN IF EXISTS "moving_to_root_id";
--> statement-breakpoint
ALTER TABLE "board" DROP COLUMN IF EXISTS "moving_at";
--> statement-breakpoint
ALTER TABLE "board" DROP COLUMN IF EXISTS "move_attempt";
