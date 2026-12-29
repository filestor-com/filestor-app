-- FIX-89 (docs/design/board-github-access-resume.md): a link paused for
-- access keeps its reconciliation chain, which checks whether GitHub answers
-- again and resumes it. A link paused before this change had its chain end,
-- so each gets one reconciliation, as queueReconcile does: at the end of the
-- next 15-minute slot, deduplicated per binding and slot.
INSERT INTO board_job (id, organization_id, kind, payload_version, payload, dedupe_key, available_at)
SELECT gen_random_uuid()::text, b.organization_id, 'board.github_reconcile', 1, jsonb_build_object('bindingId', b.id),
  'reconcile:' || b.id || ':' || s.slot, to_timestamp(s.slot * 900)
FROM board_github_binding b CROSS JOIN (SELECT floor(extract(epoch FROM now()) / 900)::bigint + 1 AS slot) s
WHERE b.status = 'paused' AND b.pause_reason = 'access'
ON CONFLICT (organization_id, kind, dedupe_key) DO NOTHING;
