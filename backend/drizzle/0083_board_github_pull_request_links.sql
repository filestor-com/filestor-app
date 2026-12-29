-- PRLINK L1 (docs/design/board-github-pr-links.md): a binding may link a
-- repository's pull requests to a board without importing its issues.
-- `pull_requests` is a third mode, so the issue import, sync, reconcile
-- and resume paths, which all select `continuous` or `import_once`, never
-- act on it.
ALTER TABLE "board_github_binding" DROP CONSTRAINT "board_github_binding_mode_check";
ALTER TABLE "board_github_binding" ADD CONSTRAINT "board_github_binding_mode_check"
  CHECK ("mode" IN ('import_once', 'continuous', 'pull_requests'));
