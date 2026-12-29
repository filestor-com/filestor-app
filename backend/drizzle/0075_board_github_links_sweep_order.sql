-- Board P2b-7: a binding's links run visits its copies oldest-swept first
-- (docs/design/board-work-tracking.md § 3.9). `links->>'sweptAt'` is ISO
-- 8601 UTC text, written only by the copy's own binding, so it orders as
-- text; never-swept copies come first.
CREATE INDEX board_github_issue_links_swept_idx ON board_github_issue (organization_id, binding_id, (links->>'sweptAt') NULLS FIRST, issue_id);
