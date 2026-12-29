-- Board P2b: pull request deliveries (docs/design/board-work-tracking.md
-- § 3.9). Check and status events name the commit they describe; its SHA is
-- identity, not content.
ALTER TABLE board_github_delivery ADD COLUMN subject_sha text CHECK (subject_sha IS NULL OR subject_sha ~ '^[0-9a-f]{40}$');
