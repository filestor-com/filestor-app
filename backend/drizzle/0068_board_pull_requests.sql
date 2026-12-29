-- Board P1a: linked pull requests (docs/design/board-work-tracking.md § 3.8,
-- § 3.8a). Per board, like G2's issue copies: a PR row belongs to the
-- binding of its base repository on the board; links belong to the issue.
-- Counts, rollups and per-family freshness only: no PR body, comments,
-- review bodies, diffs, logs or annotations.
CREATE TABLE board_pr (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  binding_id text NOT NULL,
  id text NOT NULL,
  repository_id bigint NOT NULL CHECK (repository_id > 0),
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 100),
  number integer NOT NULL CHECK (number > 0),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 1024),
  html_url text NOT NULL CHECK (html_url LIKE 'https://github.com/%' AND char_length(html_url) <= 512),
  state text NOT NULL CHECK (state IN ('draft', 'open', 'merged', 'closed')),
  head_label text NOT NULL CHECK (char_length(head_label) BETWEEN 1 AND 512),
  base_ref text NOT NULL CHECK (char_length(base_ref) BETWEEN 1 AND 512),
  head_sha text NOT NULL CHECK (head_sha ~ '^[0-9a-f]{40}$'),
  author_github_id bigint,
  author_login text CHECK (author_login IS NULL OR char_length(author_login) BETWEEN 1 AND 100),
  merged_by_github_id bigint,
  merged_by_login text CHECK (merged_by_login IS NULL OR char_length(merged_by_login) BETWEEN 1 AND 100),
  commits integer CHECK (commits IS NULL OR commits >= 0),
  additions integer CHECK (additions IS NULL OR additions >= 0),
  deletions integer CHECK (deletions IS NULL OR deletions >= 0),
  changed_files integer CHECK (changed_files IS NULL OR changed_files >= 0),
  mergeable_state text NOT NULL DEFAULT 'unknown' CHECK (mergeable_state IN
    ('clean', 'blocked', 'behind', 'dirty', 'unstable', 'has_hooks', 'draft', 'unknown')),
  approvals smallint NOT NULL DEFAULT 0 CHECK (approvals >= 0),
  changes_requested smallint NOT NULL DEFAULT 0 CHECK (changes_requested >= 0),
  pending_requests smallint NOT NULL DEFAULT 0 CHECK (pending_requests >= 0),
  reviewers_truncated boolean NOT NULL DEFAULT false,
  checks_rollup text NOT NULL DEFAULT 'pending' CHECK (checks_rollup IN ('none', 'passing', 'pending', 'failing', 'unknown')),
  checks_total integer NOT NULL DEFAULT 0 CHECK (checks_total >= 0),
  checks_failing integer NOT NULL DEFAULT 0 CHECK (checks_failing >= 0),
  checks_truncated boolean NOT NULL DEFAULT false,
  checks_announced text CHECK (checks_announced IN ('failing', 'passing')),
  -- Shortened source strings (§ 3.2); check_name when any stored check name was cut.
  truncated_fields text[] NOT NULL DEFAULT '{}' CHECK (truncated_fields <@ ARRAY['title', 'head_label', 'base_ref', 'check_name']::text[]),
  -- {pr, reviews, checks, statuses}: {coverage, verifiedAt, readStartedAt, retrieved, total, pages: [{url, etag}] ≤ 10}
  family jsonb NOT NULL CHECK (jsonb_typeof(family) = 'object' AND octet_length(family::text) <= 32768),
  source_created_at timestamptz NOT NULL,
  source_updated_at timestamptz NOT NULL,
  merged_at timestamptz,
  closed_at timestamptz,
  PRIMARY KEY (organization_id, board_id, id),
  UNIQUE (organization_id, board_id, repository_id, node_id),
  FOREIGN KEY (organization_id, board_id) REFERENCES board (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, board_id, binding_id) REFERENCES board_github_binding (organization_id, board_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX board_pr_sha_idx ON board_pr (organization_id, repository_id, head_sha);
--> statement-breakpoint
CREATE INDEX board_pr_number_idx ON board_pr (organization_id, repository_id, number);
--> statement-breakpoint
CREATE INDEX board_pr_binding_idx ON board_pr (organization_id, binding_id);
--> statement-breakpoint
CREATE TABLE board_pr_link (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  pr_id text NOT NULL,
  closes boolean NOT NULL DEFAULT false,
  mentions boolean NOT NULL DEFAULT false,
  CONSTRAINT board_pr_link_kind CHECK (closes OR mentions),
  PRIMARY KEY (organization_id, board_id, issue_id, pr_id),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_issue (organization_id, board_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, board_id, pr_id) REFERENCES board_pr (organization_id, board_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX board_pr_link_pr_idx ON board_pr_link (organization_id, board_id, pr_id);
--> statement-breakpoint
CREATE TABLE board_pr_reviewer (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  pr_id text NOT NULL,
  reviewer_key text NOT NULL CHECK (reviewer_key ~ '^(user:[1-9][0-9]{0,18}|team:[A-Za-z0-9._-]{1,100})$'),
  login text NOT NULL CHECK (char_length(login) BETWEEN 1 AND 100),
  state text NOT NULL CHECK (state IN ('approved', 'changes_requested', 'dismissed', 'requested')),
  previous_state text CHECK (previous_state IN ('approved', 'changes_requested', 'dismissed')),
  submitted_at timestamptz,
  PRIMARY KEY (organization_id, board_id, pr_id, reviewer_key),
  FOREIGN KEY (organization_id, board_id, pr_id) REFERENCES board_pr (organization_id, board_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_pr_check (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  pr_id text NOT NULL,
  check_key text NOT NULL CHECK (check_key ~ '^(run:[1-9][0-9]{0,18}|status:.+)$' AND char_length(check_key) <= 1031),
  head_sha text NOT NULL CHECK (head_sha ~ '^[0-9a-f]{40}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  app_slug text CHECK (app_slug IS NULL OR char_length(app_slug) BETWEEN 1 AND 100),
  status text NOT NULL CHECK (char_length(status) BETWEEN 1 AND 32),
  conclusion text CHECK (conclusion IS NULL OR char_length(conclusion) BETWEEN 1 AND 32),
  details_url text CHECK (details_url IS NULL OR (details_url LIKE 'https://%' AND char_length(details_url) <= 2048)),
  completed_at timestamptz,
  PRIMARY KEY (organization_id, board_id, pr_id, check_key),
  FOREIGN KEY (organization_id, board_id, pr_id) REFERENCES board_pr (organization_id, board_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_pr_exclusion (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  repository_id bigint NOT NULL CHECK (repository_id > 0),
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 100),
  created_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, board_id, repository_id, node_id),
  FOREIGN KEY (organization_id, board_id) REFERENCES board (organization_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE board_github_issue
  ADD COLUMN linked_outside_scope boolean NOT NULL DEFAULT false,
  ADD COLUMN linked_not_loaded boolean NOT NULL DEFAULT false,
  ADD COLUMN links_truncated boolean NOT NULL DEFAULT false,
  ADD COLUMN links jsonb CHECK (links IS NULL OR (jsonb_typeof(links) = 'object' AND octet_length(links::text) <= 4096));
