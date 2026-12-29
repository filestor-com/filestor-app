-- P2c phase 2 (issue #74): tighten share_token.token_hash to NOT NULL and
-- retire every code path that reads the legacy plaintext `token` column.
--
-- Phase 1 (migration 0025) added `token_hash` nullable and kept `token` for
-- rolling-deploy + rollback safety. That rollout has been stable for multiple
-- release cycles, so the phase-2 invariants now hold:
--   - every post-0025 write populates `token_hash` and leaves `token` NULL
--   - the old-pod code path that wrote plaintext-only rows is fully retired
--
-- Steps:
--   1. Defensive backfill of any rows still missing token_hash (none expected
--      in steady state; a row that IS missing it means an ancient pod wrote
--      it and its share URL is unresolvable by new code anyway — hashing the
--      plaintext restores resolvability before the column is dropped).
--   2. SET NOT NULL on token_hash — the invariant the security finding needs.
--   3. Drop the old plaintext-token unique index (the constraint was only
--      meaningful for the retired plaintext flow; token_hash_uniq is the
--      live uniqueness guarantee).
--
-- The physical `token` column is RETAINED here deliberately: pre-0033
-- replicas still SELECT it (full-row reads and the plaintext fallback), so
-- dropping it in the same release that introduces this migration would
-- 500 share resolution on old pods during a rolling deploy. Post-0033 code
-- never references the column — it is removed from the Drizzle schema — so
-- a follow-up migration can DROP COLUMN safely once this release has fully
-- rolled out.

UPDATE "share_token"
   SET "token_hash" = encode(sha256("token"::bytea), 'hex')
 WHERE "token_hash" IS NULL AND "token" IS NOT NULL;

ALTER TABLE "share_token" ALTER COLUMN "token_hash" SET NOT NULL;

DROP INDEX IF EXISTS "share_token_token_uniq";
