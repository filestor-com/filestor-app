-- S1l-4b (docs/design/board-storage-sqlite-r2.md section 15.7): every board
-- lives in one SQLite file in its workspace's root, so the Postgres board-data
-- tables go. Nothing is migrated: boards are new, and a board not in a root
-- is development data. Deleting it cascades to its grants, states and data.
DELETE FROM "board" WHERE "storage" <> 'bucket' OR "root_id" IS NULL;
--> statement-breakpoint
DROP TABLE "board_pr_link";
--> statement-breakpoint
DROP TABLE "board_pr_check";
--> statement-breakpoint
DROP TABLE "board_pr_reviewer";
--> statement-breakpoint
DROP TABLE "board_pr_exclusion";
--> statement-breakpoint
DROP TABLE "board_pr";
--> statement-breakpoint
DROP TABLE "board_github_issue_label";
--> statement-breakpoint
DROP TABLE "board_github_issue_assignee";
--> statement-breakpoint
DROP TABLE "board_github_comment";
--> statement-breakpoint
DROP TABLE "board_github_issue";
--> statement-breakpoint
DROP TABLE "board_github_label";
--> statement-breakpoint
DROP TABLE "board_github_milestone";
--> statement-breakpoint
DROP TABLE "board_github_exclusion";
--> statement-breakpoint
DROP TABLE "board_asset";
--> statement-breakpoint
-- An issue's open question and a comment's issue reference each other.
DROP TABLE "board_activity", "board_comment", "board_issue";
--> statement-breakpoint
DROP FUNCTION IF EXISTS board_assignee_revision();
--> statement-breakpoint
-- Every board is in a root: the storage mode and Postgres numbering go.
ALTER TABLE "board" DROP CONSTRAINT "board_storage_valid";
--> statement-breakpoint
ALTER TABLE "board" DROP COLUMN "storage";
--> statement-breakpoint
ALTER TABLE "board" DROP COLUMN "next_issue_number";
--> statement-breakpoint
ALTER TABLE "board" ALTER COLUMN "root_id" SET NOT NULL;
