-- Imports removed (docs/design/board-github-imports-removed.md, PR 5b): a
-- GitHub binding is a pull-request link and nothing else. Production had no
-- binding left in an import mode when this shipped; the conversions below
-- are for any other deployment, and match what the release job did.
--
-- 1. A live binding (neither unlinked nor being removed) whose mode, status
-- or pause reason the new checks refuse becomes a pull-request link, as the
-- release job's convertToPullRequests did: `complete`, unless paused for
-- access, which stays paused (that pause withholds its pull requests, G3d);
-- the next generation, so any run still under way stops; errors cleared but
-- an access pause's. Statuses only imports used (`importing`, `partial`,
-- `failed`, and `queued` with an import's mode) and pauses for `billing`,
-- `archived` or `manual` (none of which a link ever resumes) all become
-- `complete`: a link has no run to finish, and the reconciliation queued
-- here, like the release job's, reads its pull requests again. Every SET
-- expression reads the row as it was.
WITH converted AS (
  UPDATE board_github_binding SET mode = 'pull_requests',
    status = CASE WHEN status = 'paused' AND pause_reason = 'access' THEN 'paused' ELSE 'complete' END,
    pause_reason = CASE WHEN status = 'paused' AND pause_reason = 'access' THEN 'access' END,
    last_error_code = CASE WHEN status = 'paused' AND pause_reason = 'access' THEN last_error_code END,
    generation = generation + 1, finished_at = coalesce(finished_at, now()), updated_at = now()
  WHERE status NOT IN ('unlinked', 'removing')
    AND (mode <> 'pull_requests' OR status IN ('importing', 'partial', 'failed') OR (status = 'paused' AND pause_reason <> 'access'))
  RETURNING organization_id, id
)
-- Its reconciliation, as queueReconcile does: at the end of the next
-- 15-minute slot, deduplicated per binding and slot.
INSERT INTO board_job (id, organization_id, kind, payload_version, payload, dedupe_key, available_at)
SELECT gen_random_uuid()::text, c.organization_id, 'board.github_reconcile', 1, jsonb_build_object('bindingId', c.id),
  'reconcile:' || c.id || ':' || s.slot, to_timestamp(s.slot * 900)
FROM converted c CROSS JOIN (SELECT floor(extract(epoch FROM now()) / 900)::bigint + 1 AS slot) s
ON CONFLICT (organization_id, kind, dedupe_key) DO NOTHING;
--> statement-breakpoint
-- 2. An unlinked binding, or one whose pull requests are being deleted,
-- keeps its status and generation (the unlink job is fenced by it) and only
-- changes mode. Neither holds a pause reason.
UPDATE board_github_binding SET mode = 'pull_requests', updated_at = now() WHERE mode <> 'pull_requests';
--> statement-breakpoint
-- 3. Jobs of the kinds that went with imports: import, issue sync, links
-- (P1 GitHub-reference links) and release. Their consumer only ended them;
-- with these rows gone it goes too. `board.github_reconcile` stays: it now
-- reconciles pull-request links only.
DELETE FROM board_job WHERE kind IN ('board.github_import', 'board.github_sync', 'board.github_links', 'board.github_release');
--> statement-breakpoint
-- 4. The import-only columns. Their own checks go with them; the account
-- and pause constraints and the live-repository index name none of them.
ALTER TABLE board_github_binding
  DROP COLUMN issue_state,
  DROP COLUMN issue_count,
  DROP COLUMN comment_count,
  DROP COLUMN excluded_count,
  DROP COLUMN partial_reasons,
  DROP COLUMN synced_through,
  DROP COLUMN deliveries_through,
  DROP COLUMN needs_reconcile,
  DROP COLUMN paused_at;
--> statement-breakpoint
-- 5. Only what a pull-request link uses.
ALTER TABLE board_github_binding DROP CONSTRAINT board_github_binding_mode_check;
--> statement-breakpoint
ALTER TABLE board_github_binding ADD CONSTRAINT board_github_binding_mode_check CHECK (mode = 'pull_requests');
--> statement-breakpoint
ALTER TABLE board_github_binding ALTER COLUMN mode SET DEFAULT 'pull_requests';
--> statement-breakpoint
ALTER TABLE board_github_binding DROP CONSTRAINT board_github_binding_status_check;
--> statement-breakpoint
ALTER TABLE board_github_binding ADD CONSTRAINT board_github_binding_status_check
  CHECK (status IN ('queued', 'complete', 'paused', 'unlinked', 'removing'));
--> statement-breakpoint
ALTER TABLE board_github_binding DROP CONSTRAINT board_github_binding_pause_reason_check;
--> statement-breakpoint
ALTER TABLE board_github_binding ADD CONSTRAINT board_github_binding_pause_reason_check CHECK (pause_reason = 'access');
