-- A recovered file can replay old events or reuse sequence numbers.
CREATE TABLE issue_audit_delivery (
  organization_id text NOT NULL,
  database_id text NOT NULL,
  event_id uuid NOT NULL,
  PRIMARY KEY (organization_id, database_id, event_id),
  FOREIGN KEY (organization_id, database_id) REFERENCES issue_database ON DELETE CASCADE
);
