-- Board G2a: GitHub import records (docs/design/board-github.md § G2
-- contract). A binding ties one board to one repository; mapping, comment,
-- label, milestone and assignee rows hold typed copies of GitHub's issue
-- data, never raw payloads; an exclusion is a content-free record of a
-- removed copy that later imports must not recreate.
CREATE UNIQUE INDEX board_github_account_org_id_uq ON board_github_account (organization_id, id);
--> statement-breakpoint
ALTER TABLE board_github_account ADD COLUMN rate_limited_until timestamptz;
--> statement-breakpoint
CREATE TABLE board_github_binding (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  id text NOT NULL,
  account_id text,
  provider_host text NOT NULL DEFAULT 'github.com' CHECK (provider_host = 'github.com'),
  repository_id bigint NOT NULL CHECK (repository_id > 0),
  repository_node_id text NOT NULL CHECK (char_length(repository_node_id) BETWEEN 1 AND 100),
  repository_full_name text NOT NULL CHECK (char_length(repository_full_name) BETWEEN 3 AND 201),
  repository_private boolean NOT NULL,
  mode text NOT NULL DEFAULT 'import_once' CHECK (mode IN ('import_once', 'continuous')),
  issue_state text NOT NULL CHECK (issue_state IN ('all', 'open')),
  status text NOT NULL CHECK (status IN ('queued', 'importing', 'complete', 'partial', 'paused', 'failed', 'unlinked', 'removing')),
  pause_reason text CHECK (pause_reason IN ('billing', 'access', 'archived')),
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
  issue_count integer NOT NULL DEFAULT 0 CHECK (issue_count >= 0),
  comment_count integer NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  excluded_count integer NOT NULL DEFAULT 0 CHECK (excluded_count >= 0),
  partial_reasons text[] NOT NULL DEFAULT '{}' CHECK (partial_reasons <@ ARRAY[
    'title_truncated', 'body_truncated', 'comment_truncated', 'comment_limit', 'source_state_unknown', 'board_limit']::text[]),
  started_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, board_id, id),
  FOREIGN KEY (organization_id, board_id) REFERENCES board (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, account_id) REFERENCES board_github_account (organization_id, id) ON DELETE SET NULL (account_id),
  -- Only an unlinked binding may lose its account.
  CONSTRAINT board_github_binding_account CHECK (account_id IS NOT NULL OR status = 'unlinked'),
  CONSTRAINT board_github_binding_pause CHECK ((status = 'paused') = (pause_reason IS NOT NULL))
);
--> statement-breakpoint
-- One live binding per board and repository (P1 relies on it too).
CREATE UNIQUE INDEX board_github_binding_repository_uq ON board_github_binding (organization_id, board_id, provider_host, repository_id)
  WHERE status <> 'unlinked';
--> statement-breakpoint
CREATE INDEX board_github_binding_account_idx ON board_github_binding (organization_id, account_id) WHERE account_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE board_github_milestone (
  organization_id text NOT NULL,
  binding_id text NOT NULL,
  milestone_id bigint NOT NULL CHECK (milestone_id > 0),
  number integer NOT NULL CHECK (number > 0),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 1024),
  description text CHECK (description IS NULL OR octet_length(description) <= 65536),
  state text NOT NULL CHECK (state IN ('open', 'closed')),
  due_on timestamptz,
  PRIMARY KEY (organization_id, binding_id, milestone_id),
  FOREIGN KEY (organization_id, binding_id) REFERENCES board_github_binding (organization_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_github_label (
  organization_id text NOT NULL,
  binding_id text NOT NULL,
  label_id bigint NOT NULL CHECK (label_id > 0),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 256),
  color text NOT NULL CHECK (color ~ '^[0-9a-fA-F]{6}$'),
  description text CHECK (description IS NULL OR char_length(description) <= 1024),
  PRIMARY KEY (organization_id, binding_id, label_id),
  FOREIGN KEY (organization_id, binding_id) REFERENCES board_github_binding (organization_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_github_issue (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  binding_id text NOT NULL,
  provider_host text NOT NULL DEFAULT 'github.com' CHECK (provider_host = 'github.com'),
  repository_id bigint NOT NULL CHECK (repository_id > 0),
  source_issue_id bigint NOT NULL CHECK (source_issue_id > 0),
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 100),
  number integer NOT NULL CHECK (number > 0),
  html_url text NOT NULL CHECK (html_url LIKE 'https://github.com/%' AND char_length(html_url) <= 512),
  source_state text NOT NULL CHECK (source_state IN ('open', 'closed')),
  source_state_reason text CHECK (source_state_reason IS NULL OR source_state_reason ~ '^[a-z_]{1,32}$'),
  author_id bigint,
  author_login text CHECK (author_login IS NULL OR char_length(author_login) BETWEEN 1 AND 100),
  milestone_id bigint,
  source_created_at timestamptz NOT NULL,
  source_updated_at timestamptz NOT NULL,
  source_closed_at timestamptz,
  last_open_state text NOT NULL DEFAULT 'todo' CHECK (last_open_state IN ('backlog', 'todo', 'in_progress')),
  title_truncated boolean NOT NULL DEFAULT false,
  body_truncated boolean NOT NULL DEFAULT false,
  imported_generation bigint NOT NULL CHECK (imported_generation > 0),
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, board_id, issue_id),
  UNIQUE (organization_id, board_id, provider_host, repository_id, node_id),
  UNIQUE (organization_id, board_id, provider_host, repository_id, source_issue_id),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_issue (organization_id, board_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, board_id, binding_id) REFERENCES board_github_binding (organization_id, board_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, binding_id, milestone_id) REFERENCES board_github_milestone (organization_id, binding_id, milestone_id)
    ON DELETE SET NULL (milestone_id)
);
--> statement-breakpoint
CREATE INDEX board_github_issue_binding_idx ON board_github_issue (organization_id, binding_id, number);
--> statement-breakpoint
CREATE TABLE board_github_issue_label (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  binding_id text NOT NULL,
  label_id bigint NOT NULL,
  PRIMARY KEY (organization_id, board_id, issue_id, label_id),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_github_issue (organization_id, board_id, issue_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, binding_id, label_id) REFERENCES board_github_label (organization_id, binding_id, label_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_github_issue_assignee (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  github_user_id bigint NOT NULL CHECK (github_user_id > 0),
  login text NOT NULL CHECK (char_length(login) BETWEEN 1 AND 100),
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  PRIMARY KEY (organization_id, board_id, issue_id, github_user_id),
  UNIQUE (organization_id, board_id, issue_id, position),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_github_issue (organization_id, board_id, issue_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_github_comment (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  id text NOT NULL,
  source_comment_id bigint NOT NULL CHECK (source_comment_id > 0),
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 100),
  author_id bigint,
  author_login text CHECK (author_login IS NULL OR char_length(author_login) BETWEEN 1 AND 100),
  html_url text NOT NULL CHECK (html_url LIKE 'https://github.com/%' AND char_length(html_url) <= 512),
  body text CHECK (body IS NULL OR octet_length(body) <= 65536),
  body_truncated boolean NOT NULL DEFAULT false,
  source_created_at timestamptz NOT NULL,
  source_updated_at timestamptz NOT NULL,
  suppressed_at timestamptz,
  suppressed_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  imported_generation bigint NOT NULL CHECK (imported_generation > 0),
  PRIMARY KEY (organization_id, board_id, issue_id, id),
  UNIQUE (organization_id, board_id, issue_id, source_comment_id),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_github_issue (organization_id, board_id, issue_id) ON DELETE CASCADE,
  -- A suppressed comment keeps only its tombstone.
  CONSTRAINT board_github_comment_suppressed CHECK ((suppressed_at IS NULL) = (body IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX board_github_comment_order_idx ON board_github_comment (organization_id, board_id, issue_id, source_created_at, source_comment_id);
--> statement-breakpoint
CREATE TABLE board_github_exclusion (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  provider_host text NOT NULL DEFAULT 'github.com' CHECK (provider_host = 'github.com'),
  repository_id bigint NOT NULL CHECK (repository_id > 0),
  source_issue_id bigint NOT NULL CHECK (source_issue_id > 0),
  removed_by_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, board_id, provider_host, repository_id, source_issue_id),
  FOREIGN KEY (organization_id, board_id) REFERENCES board (organization_id, id) ON DELETE CASCADE
);
