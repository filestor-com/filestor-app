-- S1e (docs/design/board-storage-sqlite-r2.md section 15.1): each board has a
-- storage mode. Every existing board, and every board until S1k turns bucket
-- storage on, is 'postgres'. A 'bucket' board names the R2 or S3 root that
-- holds its database; that root cannot be deleted while the board uses it.
ALTER TABLE "board" ADD COLUMN "storage" text DEFAULT 'postgres' NOT NULL;
--> statement-breakpoint
ALTER TABLE "board" ADD COLUMN "root_id" text REFERENCES "root"("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "board" ADD CONSTRAINT "board_storage_valid" CHECK (
  ("storage" = 'postgres' AND "root_id" IS NULL) OR ("storage" = 'bucket' AND "root_id" IS NOT NULL)
);
