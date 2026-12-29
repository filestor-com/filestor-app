-- P2c phase 1: introduce share_token.token_hash; keep plaintext column.
--
-- The audit finding (2.3) is closed for NEW shares created after this
-- migration ships: the service writes only `token_hash`, never the
-- plaintext `token` column. Existing rows keep their plaintext copy so
-- public download URLs created before this migration continue to work
-- AND so a rollback after deploy can fall back to the old code path
-- without breaking active shares.
--
-- Two-phase rollout (this is phase 1):
--   Phase 1 (this migration):
--     - ADD `token_hash` (nullable — see below).
--     - Backfill existing rows from the plaintext column.
--     - Add a unique index on `token_hash` (NULLs don't collide in
--       a Postgres unique index, so old-pod INSERTs that omit it
--       still work).
--     - `DROP NOT NULL` on `token` so new code can leave it NULL.
--   Phase 2 (future migration 0026, after the next release is stable):
--     - Backfill any rows still missing `token_hash` (none expected
--       in steady state, but defensive).
--     - `SET NOT NULL` on `token_hash`.
--     - `DROP COLUMN token` and its legacy unique index.
--
-- Why `token_hash` is NULLABLE in phase 1:
--   Old pods running the pre-PR code don't know about `token_hash`.
--   Their `INSERT INTO share_token (token, ...)` would fail with
--   `null value in column "token_hash" violates not-null constraint`
--   if we set NOT NULL here, breaking rolling deploys. By leaving it
--   nullable, old-pod INSERTs continue to succeed (with `token_hash`
--   left NULL); the next migration tightens the constraint once all
--   pods have been upgraded.
--
-- Rollback safety:
--   - Code revert keeps working because `token` is intact and old
--     rows still carry plaintext.
--   - New rows (post-deploy) have `token = NULL`; old code reading
--     by `WHERE token = X` silently returns 404 for those (acceptable
--     degradation — they were created by code that knows the new
--     download path).
--
-- 192-bit entropy on the token means sha256 (single-round, no salt) is
-- adequate — brute-force is computationally infeasible. We don't need
-- argon2/scrypt here.

ALTER TABLE "share_token" ADD COLUMN IF NOT EXISTS "token_hash" text;

-- Backfill: hash existing plaintext tokens. The double-encode trick
-- is the canonical Postgres-native sha256-hex pattern; `sha256()` is
-- built into PG ≥ 11 (we're on 17) and returns bytea.
UPDATE "share_token"
   SET "token_hash" = encode(sha256("token"::bytea), 'hex')
 WHERE "token_hash" IS NULL;

-- DELIBERATELY NOT setting `token_hash` to NOT NULL in this migration.
-- That happens in 0026 once all pods are on the new code path. See
-- the phase-2 section in the header above.

-- The plaintext `token` column must allow NULL because the new code
-- path writes only `token_hash` for new shares. Existing rows keep
-- their plaintext; new rows have token=NULL and token_hash populated.
ALTER TABLE "share_token" ALTER COLUMN "token" DROP NOT NULL;

-- Unique on `token_hash`. Postgres treats NULLs as distinct in unique
-- indexes by default, so old-pod INSERTs that leave `token_hash` NULL
-- don't violate this constraint.
CREATE UNIQUE INDEX IF NOT EXISTS "share_token_token_hash_uniq"
  ON "share_token" USING btree ("token_hash");
