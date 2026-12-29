// Pure Board domain → DTO mappers. Bigint counters become decimal strings and
// timestamps ISO strings; no policy is decided here.
import type { Board, BoardActivity, BoardAssignee, BoardComment, BoardIssue } from "@filestor/shared/boards";
import type { ReadableBoard } from "../../services/board-access.service";
import type { BoardActivityRecord, BoardAssigneeRecord, BoardCommentRecord, BoardIssueReadRecord } from "../../services/board-ports";

const iso = (date: Date | null) => (date === null ? null : date.toISOString());

export function toBoardDto(readable: ReadableBoard, groupIds: string[] | null = null): Board {
  const { board, capabilities } = readable;
  return {
    id: board.id,
    key: board.key,
    name: board.name,
    readMode: board.readMode,
    settingsRev: board.settingsRev.toString(),
    archivedAt: iso(board.archivedAt),
    createdAt: board.createdAt.toISOString(),
    updatedAt: board.updatedAt.toISOString(),
    capabilities: { ...capabilities },
    rootId: board.rootId,
    ...(groupIds === null ? {} : { groupIds: [...groupIds] }),
  };
}

export function toBoardIssueDto(boardKey: string, issue: BoardIssueReadRecord): BoardIssue {
  const effective = issue.assigneeMemberId !== null && issue.assigneeEffective;
  return {
    id: issue.id,
    boardId: issue.boardId,
    number: issue.number.toString(),
    key: `${boardKey}-${issue.number.toString()}`,
    title: issue.title,
    description: issue.description,
    state: issue.state,
    stateId: issue.stateId,
    priority: issue.priority,
    assignee: effective ? { memberId: issue.assigneeMemberId!, name: issue.assigneeName ?? "" } : null,
    assigneeUnavailable: issue.assigneeMemberId !== null && !issue.assigneeEffective,
    dueDate: issue.dueDate,
    archivedAt: iso(issue.archivedAt),
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
    stateChangedAt: iso(issue.work.stateChangedAt),
    lastWork: issue.work.lastWorkAt && issue.work.lastWorkOrigin ? {
      at: issue.work.lastWorkAt.toISOString(),
      by: issue.work.lastWorkUserId === null ? null : { userId: issue.work.lastWorkUserId, name: issue.lastWorkUserName ?? "" },
      origin: issue.work.lastWorkOrigin,
      client: issue.work.lastWorkClient,
    } : null,
    openQuestion: issue.work.openQuestionCommentId && issue.openQuestion ? {
      commentId: issue.work.openQuestionCommentId,
      author: issue.openQuestion.authorUserId === null ? null : { userId: issue.openQuestion.authorUserId, name: issue.openQuestion.authorName ?? "" },
      createdAt: issue.openQuestion.createdAt.toISOString(),
    } : null,
    // Always null; kept while the SDK pins it (board-github-imports-removed.md § SDK operations).
    pullRequests: issue.pullRequests ? { ...issue.pullRequests } : null,
    revisions: {
      title: issue.revisions.title.toString(),
      description: issue.revisions.description.toString(),
      state: issue.revisions.state.toString(),
      priority: issue.revisions.priority.toString(),
      assignee: issue.revisions.assignee.toString(),
      dueDate: issue.revisions.dueDate.toString(),
      order: issue.revisions.order.toString(),
      archive: issue.revisions.archive.toString(),
    },
  };
}

export function toBoardAssigneeDto(row: BoardAssigneeRecord): BoardAssignee {
  return { memberId: row.memberId, name: row.name };
}

export function toBoardCommentDto(comment: BoardCommentRecord): BoardComment {
  return {
    id: comment.id,
    issueId: comment.issueId,
    body: comment.redactedAt === null ? comment.body : null,
    redactedAt: iso(comment.redactedAt),
    author: comment.authorUserId === null ? null : { userId: comment.authorUserId, name: comment.authorName ?? "" },
    bodyRev: comment.bodyRev.toString(),
    createdAt: comment.createdAt.toISOString(),
    updatedAt: comment.updatedAt.toISOString(),
    intent: comment.intent,
    origin: comment.origin,
    clientLabel: comment.clientLabel,
    question: comment.question ? {
      state: comment.question.state,
      reason: comment.question.reason,
      resolvedAt: iso(comment.question.resolvedAt),
      resolvedBy: comment.question.resolvedByUserId === null ? null : { userId: comment.question.resolvedByUserId, name: comment.question.resolvedByName ?? "" },
    } : null,
  };
}

export function toBoardActivityDto(row: BoardActivityRecord): BoardActivity {
  return {
    sequence: row.sequence.toString(),
    action: row.action,
    fields: [...row.fields],
    actor: row.actorUserId === null ? null : { userId: row.actorUserId, name: row.actorName ?? "" },
    createdAt: row.createdAt.toISOString(),
    origin: row.origin,
    clientLabel: row.clientLabel,
  };
}
