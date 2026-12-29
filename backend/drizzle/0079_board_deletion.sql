-- Board deletion (docs/design/board-deletion.md). A deleting board is gone for
-- every reader and writer; its delete job purges its images and file, then
-- removes the row. A board's image purge records why it was made.
ALTER TABLE "board" ADD COLUMN "deleting_at" timestamptz;
--> statement-breakpoint
ALTER TABLE board_asset_purge DROP CONSTRAINT board_asset_purge_reason_check;
--> statement-breakpoint
ALTER TABLE board_asset_purge ADD CONSTRAINT board_asset_purge_reason_check
  CHECK (reason IN ('asset_delete', 'upload_abandoned', 'workspace_delete', 'imported_copy', 'board_delete'));
