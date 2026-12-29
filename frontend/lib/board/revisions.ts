import type { BoardIssue, BoardIssueField, BoardIssueRevisionsDto } from "@filestor/shared/boards";

/** A patchable field, as `PATCH` names it: `stateId` names the issue's
 *  board state (docs/design/board-custom-states.md). */
export type BoardIssuePatchField = BoardIssueField | "stateId";

/** The revision that guards each patchable field: the state revision
 *  guards both `state` (the category) and `stateId`. */
export const FIELD_REVISION: Record<BoardIssuePatchField, keyof BoardIssueRevisionsDto> = {
  title: "title", description: "description", state: "state", stateId: "state", priority: "priority", assigneeMemberId: "assignee", dueDate: "dueDate",
};

/** The issue properties each revision covers. */
const REVISION_PROPS: Record<keyof BoardIssueRevisionsDto, ReadonlyArray<keyof BoardIssue>> = {
  title: ["title"], description: ["description"], state: ["state", "stateId"], priority: ["priority"],
  assignee: ["assignee", "assigneeUnavailable"], dueDate: ["dueDate"], order: [], archive: ["archivedAt"],
};

function newer(a: string, b: string): boolean {
  try {
    return BigInt(a) > BigInt(b);
  } catch {
    return false;
  }
}

/**
 * Merges an answer into the cached issue field by field: a field takes the
 * incoming value only when its revision is not older, so a late answer for
 * an older revision never reverts a newer value
 * (docs/design/board-native-ui.md § Commands).
 */
export function mergeIssue(cached: BoardIssue | undefined, incoming: BoardIssue): BoardIssue {
  if (!cached || cached.id !== incoming.id) return incoming;
  const merged: Record<string, unknown> = { ...incoming, revisions: { ...incoming.revisions } };
  const revisions = merged.revisions as BoardIssueRevisionsDto;
  for (const key of Object.keys(REVISION_PROPS) as Array<keyof BoardIssueRevisionsDto>) {
    if (!newer(cached.revisions[key], incoming.revisions[key])) continue;
    revisions[key] = cached.revisions[key];
    for (const prop of REVISION_PROPS[key]) merged[prop] = cached[prop];
  }
  return merged as unknown as BoardIssue;
}

/** The value a field shows, as the patch API names it. */
export function fieldValue(issue: BoardIssue, field: BoardIssuePatchField): unknown {
  return field === "assigneeMemberId" ? issue.assignee?.memberId ?? null : issue[field];
}
