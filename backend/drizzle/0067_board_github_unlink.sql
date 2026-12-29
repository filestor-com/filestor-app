-- Board G2e: unlinking (docs/design/board-github.md § G2 contract). A binding
-- whose copies are being deleted (`removing`) no longer holds its repository
-- slot on the board and no longer needs its account, like an unlinked one.
-- A new import adopts retained copies; their source comments drop to
-- generation 0 ("not yet seen by the adopting binding").
ALTER TABLE board_github_binding DROP CONSTRAINT board_github_binding_account;
--> statement-breakpoint
ALTER TABLE board_github_binding ADD CONSTRAINT board_github_binding_account
  CHECK (account_id IS NOT NULL OR status IN ('unlinked', 'removing'));
--> statement-breakpoint
DROP INDEX board_github_binding_repository_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX board_github_binding_repository_uq ON board_github_binding (organization_id, board_id, provider_host, repository_id)
  WHERE status NOT IN ('unlinked', 'removing');
--> statement-breakpoint
ALTER TABLE board_github_comment DROP CONSTRAINT board_github_comment_imported_generation_check;
--> statement-breakpoint
ALTER TABLE board_github_comment ADD CONSTRAINT board_github_comment_imported_generation_check CHECK (imported_generation >= 0);
