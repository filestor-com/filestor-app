-- Custom states (docs/design/board-custom-states.md, PR 5): a board's states
-- live in its file (board file schema v13's board_state table), so M1's
-- Postgres placeholder goes. It only ever held the five fixed codes for each
-- board; nothing reads it, and no foreign key references it since 0082
-- dropped board_issue.
DROP TABLE "board_state";
