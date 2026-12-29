-- Board G3b: continuous sync (docs/design/board-github.md § G3 contract).
-- A copy whose GitHub issue was deleted or transferred keeps a tombstone:
-- the mapping records when, and sync leaves it alone afterwards.
ALTER TABLE board_github_issue ADD COLUMN source_deleted_at timestamptz;
-- Each continuous binding consumes the repository's stored deletions through
-- its own watermark, so two boards syncing one repository both see them.
ALTER TABLE board_github_binding ADD COLUMN deliveries_through timestamptz;
