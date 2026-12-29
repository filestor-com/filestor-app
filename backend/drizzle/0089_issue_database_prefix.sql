-- docs/design/issues.md: a prefix ever used by tickets cannot become a
-- Board key. A retired row can be claimed by another issue database.
CREATE TABLE issue_database_prefix (
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
  database_id text CHECK (database_id <> ''),
  PRIMARY KEY (organization_id, key),
  UNIQUE (organization_id, database_id)
);
