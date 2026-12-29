-- Only final deletion authorizes pruning Board links, even after a restore.
CREATE TABLE issue_database_tombstone (
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  database_id text NOT NULL,
  PRIMARY KEY (organization_id, database_id)
);
