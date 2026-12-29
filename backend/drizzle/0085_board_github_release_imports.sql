-- Imports removed (docs/design/board-github-imports-removed.md, PR 2): every
-- binding that ever imported issues gets one `board.github_release` job. It
-- turns a live import into a `pull_requests` link and releases its copies as
-- regular board issues; for an unlinked import with kept copies, only the
-- latter. A binding whose copies are being deleted (`removing`) is left to
-- its unlink job. The dedupe key makes a rerun of this migration harmless.
INSERT INTO board_job (id, organization_id, kind, payload_version, payload, dedupe_key)
SELECT gen_random_uuid()::text, organization_id, 'board.github_release', 1, jsonb_build_object('bindingId', id), 'release:' || id
FROM board_github_binding
WHERE mode IN ('import_once', 'continuous') AND status <> 'removing'
ON CONFLICT (organization_id, kind, dedupe_key) DO NOTHING;
