CREATE TABLE support_ticket (
  number integer GENERATED ALWAYS AS IDENTITY (START WITH 1001) PRIMARY KEY,
  owner_id text REFERENCES "user"(id) ON DELETE CASCADE,
  guest_digest text,
  name text NOT NULL,
  email text NOT NULL,
  category text NOT NULL,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_identity CHECK ((owner_id IS NULL) <> (guest_digest IS NULL))
);
--> statement-breakpoint
CREATE INDEX support_owner ON support_ticket (owner_id, updated_at);
--> statement-breakpoint
CREATE INDEX support_status ON support_ticket (status, updated_at);
--> statement-breakpoint
CREATE TABLE support_reply (
  id text PRIMARY KEY,
  ticket integer NOT NULL REFERENCES support_ticket(number) ON DELETE CASCADE,
  from_support boolean NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX support_thread ON support_reply (ticket);
--> statement-breakpoint
CREATE TABLE support_file (
  id text PRIMARY KEY,
  ticket integer NOT NULL REFERENCES support_ticket(number) ON DELETE CASCADE,
  reply_id text REFERENCES support_reply(id) ON DELETE CASCADE,
  name text NOT NULL,
  size integer NOT NULL,
  data bytea NOT NULL
);
--> statement-breakpoint
CREATE INDEX support_files ON support_file (ticket);
