-- Board-owned images (docs/design/board-assets.md § Asset metadata, Cleanup
-- and lifecycle). Size, hash and media type describe the stored normalized
-- bytes; a pending row reserves the 10 MiB output bound against the quota.
CREATE TABLE board_asset (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  id text NOT NULL,
  object_key text NOT NULL UNIQUE,
  state text NOT NULL CHECK (state IN ('pending', 'ready', 'deleting', 'failed')),
  media_type text CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp')),
  byte_size bigint NOT NULL CHECK (byte_size >= 0 AND byte_size <= 10485760),
  sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  original_name text CHECK (char_length(original_name) <= 255),
  created_by_member_id text,
  error_code text,
  generation bigint NOT NULL DEFAULT 1,
  normalization_version integer,
  metadata_stripped boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, board_id, issue_id, id),
  CONSTRAINT board_asset_id_uq UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_issue ON DELETE CASCADE,
  FOREIGN KEY (organization_id, created_by_member_id)
    REFERENCES member(organization_id, id) ON DELETE SET NULL (created_by_member_id),
  CONSTRAINT board_asset_ready_ck CHECK (state <> 'ready' OR (
    media_type IS NOT NULL AND sha256 IS NOT NULL AND normalization_version IS NOT NULL AND metadata_stripped IS TRUE))
);
CREATE INDEX board_asset_quota_idx ON board_asset (organization_id, board_id, state);
CREATE INDEX board_asset_pending_idx ON board_asset (state, created_at);

-- Admitted object writes, fenced against purges. Deliberately no tenant or
-- asset foreign key: an intent outlives the rows it was admitted for.
CREATE TABLE board_asset_write (
  id uuid PRIMARY KEY,
  organization_id text NOT NULL,
  asset_id text NOT NULL,
  object_key text NOT NULL,
  generation bigint NOT NULL,
  admitted_at timestamptz NOT NULL DEFAULT now(),
  write_deadline timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('active', 'settled', 'uncertain')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_asset_write_tenant_idx ON board_asset_write (organization_id, state);
CREATE INDEX board_asset_write_key_idx ON board_asset_write (object_key);

-- Durable purge instructions (a key manifest or one owned prefix) with their
-- delayed re-sweep progress. Outside every tenant/issue/asset cascade; the
-- cleanup job references a row here instead of carrying the keys.
CREATE TABLE board_asset_purge (
  id uuid PRIMARY KEY,
  organization_id text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('prefix', 'keys')),
  prefix text,
  object_keys text[],
  reason text NOT NULL CHECK (reason IN ('asset_delete', 'upload_abandoned', 'workspace_delete', 'imported_copy')),
  removed_at timestamptz NOT NULL DEFAULT now(),
  -- T: the later of removal and the latest affected admitted write deadline.
  sweep_after timestamptz NOT NULL,
  immediate_at timestamptz,
  first_pass_at timestamptz,
  final_pass_at timestamptz,
  deleted_count bigint NOT NULL DEFAULT 0,
  completion_basis text CHECK (completion_basis IN ('delayed_resweeps')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_asset_purge_scope_ck CHECK (
    (scope = 'prefix' AND prefix IS NOT NULL AND object_keys IS NULL)
    OR (scope = 'keys' AND prefix IS NULL AND object_keys IS NOT NULL AND cardinality(object_keys) BETWEEN 1 AND 1000))
);
CREATE INDEX board_asset_purge_tenant_idx ON board_asset_purge (organization_id, created_at);
