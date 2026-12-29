-- Board P2a: J1 re-armable coalescing (docs/design/board-jobs-runtime.md
-- § Durable records amendment; docs/design/board-work-tracking.md § 3.9).
-- requested_generation counts enqueues of a (organization, kind, dedupe key);
-- claimed_generation is fixed when a run starts (empty cursor) and kept by
-- claims that resume a saved cursor; completed_generation is the generation
-- the last finished run covered.
ALTER TABLE board_job ADD COLUMN requested_generation bigint NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE board_job ADD COLUMN claimed_generation bigint;
--> statement-breakpoint
ALTER TABLE board_job ADD COLUMN completed_generation bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
-- Every existing job is at generation 1: in-flight and resumable runs started
-- under it, and finished receipts covered it, so they stay prunable.
UPDATE board_job SET claimed_generation = 1, completed_generation = CASE WHEN state = 'done' THEN 1 ELSE 0 END;
--> statement-breakpoint
ALTER TABLE board_job ADD CONSTRAINT board_job_generations_valid CHECK (
  requested_generation >= 1
  AND (claimed_generation IS NULL OR claimed_generation BETWEEN 1 AND requested_generation)
  AND completed_generation BETWEEN 0 AND requested_generation
);
