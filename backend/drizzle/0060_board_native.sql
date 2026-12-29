-- Board M1a: native boards, issues, comments, activity and request receipts.
-- docs/design/board-m1-domain.md § Schema. Additive only: no existing table,
-- index or row changes apart from the two composite reference targets below.
-- pg_trgm is a trusted extension, so the database-owner app role can create it
-- without superuser credentials (docs/design/security-postgres-app-role.md).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE UNIQUE INDEX board_member_org_id_uq ON member (organization_id, id);
--> statement-breakpoint
CREATE UNIQUE INDEX board_group_org_id_uq ON "group" (organization_id, id);
--> statement-breakpoint
CREATE TABLE board (
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  id text NOT NULL,
  key text NOT NULL CHECK (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  read_mode text NOT NULL DEFAULT 'open' CHECK (read_mode IN ('open','restricted')),
  next_issue_number bigint NOT NULL DEFAULT 1 CHECK (next_issue_number > 0),
  settings_rev bigint NOT NULL DEFAULT 1 CHECK (settings_rev > 0),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, key)
);
--> statement-breakpoint
CREATE TABLE board_group_grant (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  group_id text NOT NULL,
  permission text NOT NULL DEFAULT 'viewer' CHECK (permission = 'viewer'),
  PRIMARY KEY (organization_id, board_id, group_id),
  FOREIGN KEY (organization_id, board_id) REFERENCES board ON DELETE CASCADE,
  FOREIGN KEY (organization_id, group_id) REFERENCES "group"(organization_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX board_grant_group_idx ON board_group_grant (organization_id, group_id, board_id);
--> statement-breakpoint
CREATE TABLE board_state (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  code text NOT NULL CHECK (code IN ('backlog','todo','in_progress','done','canceled')),
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 4),
  PRIMARY KEY (organization_id, board_id, code),
  UNIQUE (organization_id, board_id, position),
  FOREIGN KEY (organization_id, board_id) REFERENCES board ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_issue (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  id text NOT NULL,
  number bigint NOT NULL CHECK (number > 0),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 240),
  description text NOT NULL DEFAULT '' CHECK (octet_length(description) <= 65536),
  state text NOT NULL DEFAULT 'todo',
  priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
  assignee_member_id text,
  due_date date,
  rank bigint NOT NULL CHECK (rank > 0),
  title_rev bigint NOT NULL DEFAULT 1 CHECK (title_rev > 0),
  description_rev bigint NOT NULL DEFAULT 1 CHECK (description_rev > 0),
  state_rev bigint NOT NULL DEFAULT 1 CHECK (state_rev > 0),
  priority_rev bigint NOT NULL DEFAULT 1 CHECK (priority_rev > 0),
  assignee_rev bigint NOT NULL DEFAULT 1 CHECK (assignee_rev > 0),
  due_date_rev bigint NOT NULL DEFAULT 1 CHECK (due_date_rev > 0),
  order_rev bigint NOT NULL DEFAULT 1 CHECK (order_rev > 0),
  archive_rev bigint NOT NULL DEFAULT 1 CHECK (archive_rev > 0),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search_document tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(description,'')), 'B')
  ) STORED,
  PRIMARY KEY (organization_id, board_id, id),
  UNIQUE (organization_id, board_id, number),
  CONSTRAINT board_issue_rank_uq UNIQUE (organization_id, board_id, rank) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (organization_id, board_id) REFERENCES board ON DELETE CASCADE,
  FOREIGN KEY (organization_id, board_id, state) REFERENCES board_state,
  FOREIGN KEY (organization_id, assignee_member_id)
    REFERENCES member(organization_id, id) ON DELETE SET NULL (assignee_member_id)
);
--> statement-breakpoint
CREATE INDEX board_issue_order_idx ON board_issue (organization_id, board_id, state, rank, id) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE INDEX board_issue_updated_idx ON board_issue (organization_id, board_id, updated_at DESC, id);
--> statement-breakpoint
CREATE INDEX board_issue_assignee_idx ON board_issue (organization_id, assignee_member_id, board_id) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE INDEX board_issue_search_idx ON board_issue USING gin (search_document);
--> statement-breakpoint
CREATE INDEX board_issue_title_trgm_idx ON board_issue USING gin (lower(title) gin_trgm_ops);
--> statement-breakpoint
-- FK-driven member removal must also invalidate a stale assignment patch.
-- Explicit repository updates already bump the revision; this never doubles it.
CREATE FUNCTION board_assignee_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.assignee_member_id IS DISTINCT FROM NEW.assignee_member_id
     AND NEW.assignee_rev = OLD.assignee_rev THEN
    NEW.assignee_rev := OLD.assignee_rev + 1;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER board_assignee_revision_before_update
  BEFORE UPDATE OF assignee_member_id ON board_issue
  FOR EACH ROW EXECUTE FUNCTION board_assignee_revision();
--> statement-breakpoint
CREATE TABLE board_comment (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  id text NOT NULL,
  author_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  body text,
  redacted_at timestamptz,
  CONSTRAINT board_comment_body_valid CHECK (
    (redacted_at IS NULL AND body IS NOT NULL AND octet_length(body) BETWEEN 1 AND 16384)
    OR (redacted_at IS NOT NULL AND body IS NULL)),
  body_rev bigint NOT NULL DEFAULT 1 CHECK (body_rev > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, board_id, issue_id, id),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_issue ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX board_comment_page_idx ON board_comment (organization_id, board_id, issue_id, created_at, id);
--> statement-breakpoint
CREATE TABLE board_activity (
  organization_id text NOT NULL,
  board_id text NOT NULL,
  issue_id text NOT NULL,
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  actor_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('created','fields_updated','moved','archived','restored','comment_created','comment_updated','comment_redacted')),
  fields text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, board_id, issue_id, sequence),
  FOREIGN KEY (organization_id, board_id, issue_id) REFERENCES board_issue ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE board_request (
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  actor_member_id text NOT NULL,
  operation text NOT NULL,
  request_key uuid NOT NULL,
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  result_ref jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id, actor_member_id, operation, request_key),
  FOREIGN KEY (organization_id, actor_member_id) REFERENCES member(organization_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX board_request_expiry_idx ON board_request (organization_id, expires_at);
