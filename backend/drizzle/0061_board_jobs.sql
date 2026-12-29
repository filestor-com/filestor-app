-- Board J1a: in-process database-backed jobs (docs/design/board-jobs-runtime.md
-- § Durable records). organization_id deliberately has no cascading FK: a
-- narrow cleanup job must survive workspace deletion.
CREATE TABLE board_job (
  id text PRIMARY KEY,
  organization_id text NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.]{0,63}$'),
  payload_version integer NOT NULL CHECK (payload_version > 0),
  payload jsonb NOT NULL CHECK (octet_length(payload::text) <= 16384),
  dedupe_key text NOT NULL CHECK (char_length(dedupe_key) BETWEEN 1 AND 256),
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','running','retry','paused','done','failed','canceled')),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  lease_owner text,
  lease_epoch bigint NOT NULL DEFAULT 0 CHECK (lease_epoch >= 0),
  lease_until timestamptz,
  cursor jsonb,
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_job_lease_valid CHECK ((state = 'running') = (lease_owner IS NOT NULL AND lease_until IS NOT NULL)),
  CONSTRAINT board_job_dedupe_uq UNIQUE (organization_id, kind, dedupe_key)
);
--> statement-breakpoint
CREATE INDEX board_job_runnable_idx ON board_job (state, available_at, organization_id, id);
--> statement-breakpoint
CREATE INDEX board_job_lease_idx ON board_job (state, lease_until);
--> statement-breakpoint
CREATE INDEX board_job_tenant_status_idx ON board_job (organization_id, state, id);
--> statement-breakpoint
CREATE TABLE board_job_tenant (
  organization_id text PRIMARY KEY,
  last_started_at timestamptz NOT NULL DEFAULT 'epoch',
  active_job_id text,
  lease_until timestamptz
);
--> statement-breakpoint
CREATE TABLE board_job_process (
  process_id text PRIMARY KEY CHECK (char_length(process_id) BETWEEN 1 AND 128),
  consumers jsonb NOT NULL,
  heartbeat_at timestamptz NOT NULL DEFAULT now()
);
