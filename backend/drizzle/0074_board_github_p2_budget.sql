-- Board P2b-5: the per-installation budget for continuous pull request work
-- (docs/design/board-work-tracking.md § 3.9): requests spent in the current
-- hour-long window, which starts at its first spend.
ALTER TABLE board_github_account ADD COLUMN p2_window_started_at timestamptz;
--> statement-breakpoint
ALTER TABLE board_github_account ADD COLUMN p2_requests integer NOT NULL DEFAULT 0 CHECK (p2_requests >= 0);
