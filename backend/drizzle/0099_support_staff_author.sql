ALTER TABLE support_reply ADD COLUMN staff_author_id text REFERENCES "user"(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX support_staff_author ON support_reply (staff_author_id);
