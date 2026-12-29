-- Board G1b: connected GitHub accounts and connect flows
-- (docs/design/board-github.md § G1 contract). No tokens and no raw GitHub
-- payloads are stored: an account row holds only the installation facts the
-- Integrations settings show, and a flow row only the hash of its state.
CREATE TABLE board_github_account (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  github_account_id bigint NOT NULL CHECK (github_account_id > 0),
  login text NOT NULL CHECK (char_length(login) BETWEEN 1 AND 100),
  account_type text NOT NULL CHECK (account_type IN ('User', 'Organization')),
  repository_selection text NOT NULL CHECK (repository_selection IN ('all', 'selected')),
  permission_issues text NOT NULL CHECK (permission_issues IN ('none', 'read', 'write')),
  permission_pull_requests text NOT NULL CHECK (permission_pull_requests IN ('none', 'read', 'write')),
  permission_checks text NOT NULL CHECK (permission_checks IN ('none', 'read', 'write')),
  permission_statuses text NOT NULL CHECK (permission_statuses IN ('none', 'read', 'write')),
  permission_metadata text NOT NULL CHECK (permission_metadata IN ('none', 'read', 'write')),
  status text NOT NULL CHECK (status IN ('active', 'suspended', 'removed', 'unreachable')),
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  connected_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  connected_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT board_github_account_installation_uq UNIQUE (organization_id, installation_id)
);
--> statement-breakpoint
CREATE INDEX board_github_account_login_idx ON board_github_account (organization_id, lower(login), id);
--> statement-breakpoint
CREATE TABLE board_github_connect_flow (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  state_hash text NOT NULL CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  return_to text NOT NULL CHECK (return_to IN ('settings')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'finishing', 'completed', 'requested', 'canceled', 'expired', 'failed')),
  error_code text CHECK (error_code IS NULL OR error_code ~ '^GITHUB_[A-Z0-9_]{1,56}$'),
  account_id text REFERENCES board_github_account(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  finished_at timestamptz,
  CONSTRAINT board_github_connect_flow_state_uq UNIQUE (state_hash),
  CONSTRAINT board_github_connect_flow_finished CHECK ((status IN ('pending', 'finishing')) = (finished_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX board_github_connect_flow_prune_idx ON board_github_connect_flow (coalesce(finished_at, expires_at));
