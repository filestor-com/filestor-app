-- S1k-7b (docs/design/board-storage-sqlite-r2.md section 15.7): a board moving
-- into a root names it. Meanwhile its data writes answer 423, and the root
-- can't be removed.
ALTER TABLE "board" ADD COLUMN "moving_to_root_id" text REFERENCES "root"("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "board" ADD COLUMN "moving_at" timestamptz;
--> statement-breakpoint
-- Each accepted move is a new attempt: its job and its file fence are its own.
ALTER TABLE "board" ADD COLUMN "move_attempt" bigint DEFAULT 0 NOT NULL;
