-- SEC-04 (docs/design/security-signup-completion-single-session.md): a paid-signup
-- completion capability mints at most one session cookie. session_issued_at is the
-- one-shot claim, set by a conditional UPDATE in the same transaction as the session
-- insert. No backfill: Filestor has not been deployed, so no signup_intent rows exist.
ALTER TABLE "signup_intent" ADD COLUMN "session_issued_at" timestamp with time zone;
