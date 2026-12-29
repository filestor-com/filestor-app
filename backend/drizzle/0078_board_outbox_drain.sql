-- S1i-2 (docs/design/board-storage-sqlite-r2.md sections 5.1 and 6): the
-- drain of a bucket board's outbox. Each applied event's ID is recorded in
-- the same transaction as its effect, so an event is applied once even when
-- a restored older board file rewinds its sequence counter.
-- outbox_drained_seq is only a hint for removing drained rows from the file.
CREATE TABLE board_outbox_event (
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  board_id text NOT NULL,
  event_id uuid NOT NULL,
  drained_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, board_id, event_id)
);
--> statement-breakpoint
CREATE INDEX board_outbox_event_drained_idx ON board_outbox_event (drained_at);
--> statement-breakpoint
ALTER TABLE board ADD COLUMN outbox_drained_seq bigint DEFAULT 0 NOT NULL;
