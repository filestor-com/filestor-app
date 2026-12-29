-- Associations are explicit. Legacy links remain in Board snapshots.
CREATE TABLE issue_board_pair (
  organization_id text NOT NULL,
  database_id text NOT NULL,
  board_id text NOT NULL,
  PRIMARY KEY (organization_id, database_id),
  UNIQUE (organization_id, board_id),
  FOREIGN KEY (organization_id, database_id) REFERENCES issue_database (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, board_id) REFERENCES board (organization_id, id) ON DELETE CASCADE
);
