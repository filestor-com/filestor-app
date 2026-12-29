-- Notes "Publish to web": render a Markdown note as a public web page.
--
-- Reuses the share_token machinery (192-bit token, SHA-256-at-rest, expiry,
-- revoke, org-scoping, access counts, R2/S3-only) but adds a `kind`
-- discriminator so a page token and a download token can't be replayed on
-- each other's public routes.
--
--   kind = 'download'  the legacy 302-to-presigned-bytes share (default).
--   kind = 'page'      a public rendered Markdown page.
--
-- Plus an optional per-user pretty alias: /<userSlug>/publish/<pageSlug>.
-- The canonical /p/<token> URL always works; the alias is purely cosmetic.

ALTER TABLE "share_token"
  ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'download';

ALTER TABLE "share_token"
  ADD COLUMN IF NOT EXISTS "page_slug" text;

-- A publisher's pretty alias must resolve to exactly one live page. Partial
-- index: only active (non-revoked) page tokens with a slug participate, so
-- revoking a page frees its slug for reuse and download tokens never collide.
CREATE UNIQUE INDEX IF NOT EXISTS "share_token_page_slug_uniq"
  ON "share_token" USING btree ("created_by_user_id", "page_slug")
  WHERE "kind" = 'page' AND "page_slug" IS NOT NULL AND "revoked_at" IS NULL;

-- Per-user publishing handle — owns the first segment of the pretty URL.
-- Globally unique because the slug lives at the URL root. Created lazily on
-- first publish; cascades away with the user.
CREATE TABLE IF NOT EXISTS "publish_profile" (
  "user_id"    text PRIMARY KEY REFERENCES "user"("id") ON DELETE CASCADE,
  "slug"       text NOT NULL,
  "created_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "publish_profile_slug_uniq"
  ON "publish_profile" USING btree ("slug");
