-- Local-disk storage was retired in favor of the filestor-agent. Any
-- root rows still using `provider = 'local'` would point at filesystem
-- paths the backend no longer has access to (the FILESTOR_ALLOWED_ROOTS
-- env var has been removed), so we hard-delete them rather than leave
-- orphan rows that can never be opened. ON DELETE CASCADE on related
-- tables (group_acl, agent enrollment, etc.) carries the cleanup through.
DELETE FROM "root" WHERE "provider" = 'local';
--> statement-breakpoint
-- Drop the column default. Previously rows defaulted to 'local' when the
-- create path didn't supply a provider; now every create call must
-- specify r2/s3/agent explicitly.
ALTER TABLE "root" ALTER COLUMN "provider" DROP DEFAULT;
