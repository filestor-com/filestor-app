// Mapping for board_issue's work-provenance columns (0063, W1a), shared by
// the Board repositories that read issue rows.
import type { BoardIssueWork, WorkAttribution } from "../../services/board-ports";

type Row = Record<string, unknown>;
const dateOrNull = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(v as string));

/** The columns, with an optional table alias (`i.`). */
export function workColumns(alias = ""): string {
  return ["state_changed_at", "last_work_at", "last_work_user_id", "last_work_origin", "last_work_client", "open_question_comment_id"]
    .map((column) => `${alias}${column}`).join(", ");
}

export function toWork(r: Row): BoardIssueWork {
  return {
    stateChangedAt: dateOrNull(r.state_changed_at),
    lastWorkAt: dateOrNull(r.last_work_at),
    lastWorkUserId: (r.last_work_user_id as string | null) ?? null,
    lastWorkOrigin: (r.last_work_origin as WorkAttribution["origin"] | null) ?? null,
    lastWorkClient: (r.last_work_client as string | null) ?? null,
    openQuestionCommentId: (r.open_question_comment_id as string | null) ?? null,
  };
}
