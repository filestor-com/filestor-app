-- docs/design/issues.md. A database holds its root and prefix through cleanup.
CREATE UNIQUE INDEX issue_root_org_id_uq ON root (organization_id, id);
--> statement-breakpoint
CREATE TABLE issue_database (
  organization_id text NOT NULL,
  id text NOT NULL,
  root_id text NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  read_mode text NOT NULL DEFAULT 'open' CHECK (read_mode IN ('open', 'restricted')),
  settings_rev bigint NOT NULL DEFAULT 1 CHECK (settings_rev > 0),
  archived_at timestamptz,
  deleting_at timestamptz CHECK (deleting_at IS NULL OR archived_at IS NOT NULL),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, id) REFERENCES issue_database_prefix (organization_id, database_id) ON DELETE RESTRICT,
  CONSTRAINT issue_database_root_fkey FOREIGN KEY (organization_id, root_id) REFERENCES root (organization_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX issue_database_root_idx ON issue_database (organization_id, root_id);
--> statement-breakpoint
CREATE TABLE issue_database_group_grant (
  organization_id text NOT NULL,
  database_id text NOT NULL,
  group_id text NOT NULL,
  PRIMARY KEY (organization_id, database_id, group_id),
  FOREIGN KEY (organization_id, database_id) REFERENCES issue_database ON DELETE CASCADE,
  FOREIGN KEY (organization_id, group_id) REFERENCES "group" (organization_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX issue_database_grant_group_idx ON issue_database_group_grant (organization_id, group_id, database_id);
