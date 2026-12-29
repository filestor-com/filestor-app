-- Board G3c: Pause sync and Resume (docs/design/board-github.md § G3
-- contract). A manager's pause is its own reason; when a binding paused
-- decides whether Resume needs a full snapshot first.
ALTER TABLE board_github_binding DROP CONSTRAINT board_github_binding_pause_reason_check;
ALTER TABLE board_github_binding ADD CONSTRAINT board_github_binding_pause_reason_check
  CHECK (pause_reason IN ('billing', 'access', 'archived', 'manual'));
ALTER TABLE board_github_binding ADD COLUMN paused_at timestamptz;
