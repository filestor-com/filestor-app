-- Board P2b-3: pull request reconciliation (docs/design/board-work-tracking.md
-- § 3.9). Each continuous binding remembers where its last listing of the
-- repository's pull requests started and the first page's validator.
ALTER TABLE board_github_binding ADD COLUMN pr_reconciled_through timestamptz;
--> statement-breakpoint
ALTER TABLE board_github_binding ADD COLUMN pr_list_etag text CHECK (pr_list_etag IS NULL OR octet_length(pr_list_etag) <= 512);
