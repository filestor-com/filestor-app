-- Board G3a: the signed GitHub delivery inbox and continuous-sync columns
-- (docs/design/board-github.md § G3 contract). A delivery keeps identity
-- only: event, action, resource IDs and the source's update time, never
-- titles, bodies, names or logins.
CREATE TABLE board_github_delivery (
  organization_id text NOT NULL,
  id text NOT NULL,
  account_id text NOT NULL,
  delivery_id text NOT NULL CHECK (delivery_id ~ '^[A-Za-z0-9-]{1,64}$'),
  event text NOT NULL CHECK (event IN ('installation', 'installation_repositories', 'repository', 'issues', 'issue_comment', 'label', 'milestone',
    'pull_request', 'pull_request_review', 'check_run', 'check_suite', 'status')),
  action text CHECK (action IS NULL OR action ~ '^[a-z_]{1,40}$'),
  repository_id bigint CHECK (repository_id IS NULL OR repository_id > 0),
  -- installation_repositories: the repositories it removed.
  repository_ids bigint[] NOT NULL DEFAULT '{}' CHECK (cardinality(repository_ids) <= 1000),
  subject_kind text NOT NULL CHECK (subject_kind IN ('issue', 'comment', 'label', 'milestone', 'installation', 'repositories', 'repository',
    'pull_request', 'review', 'check', 'status')),
  subject_id bigint CHECK (subject_id IS NULL OR subject_id > 0),
  subject_number integer CHECK (subject_number IS NULL OR subject_number > 0),
  source_updated_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id) REFERENCES organization (id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, account_id) REFERENCES board_github_account (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX board_github_delivery_account_delivery_uq ON board_github_delivery (account_id, delivery_id);
CREATE INDEX board_github_delivery_pending_idx ON board_github_delivery (organization_id, account_id, received_at) WHERE processed_at IS NULL;
CREATE INDEX board_github_delivery_repository_idx ON board_github_delivery (organization_id, repository_id) WHERE processed_at IS NULL;
CREATE INDEX board_github_delivery_processed_idx ON board_github_delivery (processed_at) WHERE processed_at IS NOT NULL;

ALTER TABLE board_github_binding
  ADD COLUMN synced_through timestamptz,
  ADD COLUMN needs_reconcile boolean NOT NULL DEFAULT false;
