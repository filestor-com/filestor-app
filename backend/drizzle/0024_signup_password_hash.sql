-- P2b: replace reversible `pending_password` (AES-256-GCM at rest, but
-- decryptable by the running backend) with Better Auth's password hash.
--
-- Why this matters: an attacker with a DB read (rogue backup, SQL
-- injection, etc.) AND backend memory access (the running process
-- holds FILESTOR_DATA_KEY) could recover live signup passwords for
-- up to INTENT_TTL_MS (24h). With this change, the column stores a
-- scrypt hash from Better Auth — irreversible.
--
-- Rollout: signup_intent rows have a 24h TTL. In-flight intents
-- pre-deploy will be unable to complete (the new code path reads
-- `password_hash`, not `pending_password`); affected users restart
-- the wizard. The pre-deploy column is dropped in the same migration
-- since the abandoned rows are short-lived and the alternative
-- (multi-deploy dual-read) adds complexity for no real benefit.

ALTER TABLE "signup_intent" ADD COLUMN IF NOT EXISTS "password_hash" text;
ALTER TABLE "signup_intent" DROP COLUMN IF EXISTS "pending_password";
