-- Group ACL grants become read-scope only.
--
-- Grants used to come in viewer / editor / admin, and editor/admin let a
-- `viewer` org member WRITE inside the granted folder. Writes are now
-- decided by org role alone (canWriteFiles); a grant only decides what a
-- viewer can read on a `restricted` root — for which every level already
-- behaved the same. So existing editor/admin grants keep exactly the read
-- access they had, as `viewer`.
--
-- No uniqueness risk: group_acl is unique per (group_id, root_id, path),
-- so rewriting `permission` can't collide two rows. The CHECK keeps any
-- future write path from reintroducing an elevated level.
UPDATE "group_acl" SET "permission" = 'viewer' WHERE "permission" <> 'viewer';
--> statement-breakpoint
ALTER TABLE "group_acl" ADD CONSTRAINT "group_acl_permission_viewer_only" CHECK ("permission" = 'viewer');
