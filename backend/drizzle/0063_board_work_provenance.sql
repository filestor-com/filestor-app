-- Board work provenance (docs/design/board-work-tracking.md § 4.5, W1a),
-- additive after M1: activity and comment origins with a self-reported client
-- label, the issue's last-work marker and state-change time, and questions
-- with an open-question pointer and stored resolution.
ALTER TABLE board_activity
  ADD COLUMN origin text NOT NULL DEFAULT 'session' CHECK (origin IN ('session','token','github_sync')),
  ADD COLUMN client_label text,
  ADD COLUMN subject_pr_id text,
  ADD CONSTRAINT board_activity_client CHECK (
    (origin = 'token') = (client_label IS NOT NULL)
    AND (client_label IS NULL OR client_label = 'unknown'
         OR client_label ~ '^[a-z][a-z0-9-]{0,31}(/[0-9A-Za-z.+-]{1,32})?$'));
--> statement-breakpoint
ALTER TABLE board_activity DROP CONSTRAINT board_activity_action_check;
--> statement-breakpoint
ALTER TABLE board_activity ADD CONSTRAINT board_activity_action_check CHECK (action IN (
  'created','fields_updated','moved','archived','restored','comment_created','comment_updated','comment_redacted',
  'source_closed','source_reopened','pr_linked','pr_unlinked','pr_state_changed','pr_checks_failing',
  'pr_checks_recovered','pr_hidden','question_answered'));
--> statement-breakpoint
CREATE INDEX board_activity_feed_idx ON board_activity (organization_id, board_id, created_at DESC, sequence DESC);
--> statement-breakpoint
ALTER TABLE board_comment
  ADD COLUMN origin text NOT NULL DEFAULT 'session' CHECK (origin IN ('session','token')),
  ADD COLUMN client_label text,
  ADD COLUMN intent text NOT NULL DEFAULT 'comment' CHECK (intent IN ('comment','question')),
  ADD COLUMN question_state text CHECK (question_state IN ('open','answered','replaced')),
  ADD COLUMN question_resolved_reason text CHECK (question_resolved_reason IN ('reply','marked','replaced')),
  ADD COLUMN question_resolved_at timestamptz,
  ADD COLUMN question_resolved_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  ADD CONSTRAINT board_comment_client CHECK ((origin = 'token') = (client_label IS NOT NULL)),
  -- One explicit branch per state; COALESCE turns a NULL result into a
  -- violation, because a CHECK that evaluates to NULL would otherwise pass.
  -- question_resolved_by_user_id may become NULL later (ON DELETE SET NULL),
  -- so resolved branches do not require it.
  ADD CONSTRAINT board_comment_question CHECK (COALESCE(
    (intent = 'comment' AND question_state IS NULL
      AND question_resolved_reason IS NULL AND question_resolved_at IS NULL
      AND question_resolved_by_user_id IS NULL)
    OR (intent = 'question' AND question_state = 'open'
      AND question_resolved_reason IS NULL AND question_resolved_at IS NULL
      AND question_resolved_by_user_id IS NULL)
    OR (intent = 'question' AND question_state = 'answered'
      AND question_resolved_reason IN ('reply','marked')
      AND question_resolved_at IS NOT NULL)
    OR (intent = 'question' AND question_state = 'replaced'
      AND question_resolved_reason = 'replaced'
      AND question_resolved_at IS NOT NULL),
    false));
--> statement-breakpoint
ALTER TABLE board_issue
  ADD COLUMN state_changed_at timestamptz,
  ADD COLUMN last_work_at timestamptz,
  ADD COLUMN last_work_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  ADD COLUMN last_work_origin text CHECK (last_work_origin IN ('session','token')),
  ADD COLUMN last_work_client text,
  ADD CONSTRAINT board_issue_work_client CHECK ((last_work_origin = 'token') = (last_work_client IS NOT NULL)),
  ADD COLUMN open_question_comment_id text,
  ADD CONSTRAINT board_issue_open_question_fk
    FOREIGN KEY (organization_id, board_id, id, open_question_comment_id)
    REFERENCES board_comment (organization_id, board_id, issue_id, id)
    ON DELETE SET NULL (open_question_comment_id);
--> statement-breakpoint
CREATE INDEX board_issue_work_idx ON board_issue
  (organization_id, board_id, last_work_origin, last_work_at DESC) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE INDEX board_issue_question_idx ON board_issue (organization_id, board_id)
  WHERE open_question_comment_id IS NOT NULL AND archived_at IS NULL;
