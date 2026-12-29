-- Per-root read-access policy. "open" preserves the legacy org-wide read
-- semantics; "restricted" turns on ACL gating via the existing group_acl
-- machinery. The default 'open' means this migration is a zero-behavior
-- change at deploy time — admins opt individual roots in via the storage
-- admin UI. See `AclService.getReadableScopes` and `canReadPath` for the
-- enforcement points, and `RootService.listVisibleByOrganization` for
-- how restricted roots are hidden from `/api/roots`.
ALTER TABLE "root" ADD COLUMN "read_mode" text NOT NULL DEFAULT 'open';
--> statement-breakpoint

ALTER TABLE "root" ADD CONSTRAINT "root_read_mode_check"
  CHECK ("read_mode" IN ('open', 'restricted'));
--> statement-breakpoint

-- Composite (organization_id, root_id) index on search_index to support
-- the ACL-filtered query path: `WHERE organization_id = $1 AND (root_id
-- IN (...) OR (root_id = $r AND file_path LIKE ...))`. The existing
-- search_index_org_idx stays for org-only pre-filters; pg_textsearch's
-- BM25 bitmap-ANDs with whichever btree wins by selectivity.
CREATE INDEX "search_index_org_root_idx" ON "search_index" ("organization_id", "root_id");
