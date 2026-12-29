-- Pending users — accounts in the middle of the signup wizard. A row is
-- created when /api/signup/send-verification fires; deleted when
-- /api/auth/sign-up/email succeeds (the user is "moved" into the real
-- `user` table via Better Auth's signup at step 3).
--
-- The signup wizard intentionally does NOT consult this table when checking
-- for duplicates at step 1 — only the `user` table is checked. That lets a
-- user retry the wizard cleanly after abandoning a prior attempt: the
-- previous pending_user row is just overwritten on the next send.
--
-- No password material is stored here. The frontend keeps the password in
-- React state across steps and passes it to Better Auth at step 3.
CREATE TABLE IF NOT EXISTS "pending_user" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pending_user_expires_at_idx" ON "pending_user" ("expires_at");
