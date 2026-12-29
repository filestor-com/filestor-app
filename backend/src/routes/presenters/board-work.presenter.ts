// Board work DTOs (docs/design/board-work-tracking.md § 5): pure mappers.
import { boardClientDisplayName, type BoardFeedItem, type BoardWorkSummary } from "@filestor/shared/boards";
import type { BoardFeedRecord } from "../../services/board-ports";
import type { BoardWorkSummaryResult } from "../../services/board-work.service";

export function toBoardFeedItemDto(boardKey: string, row: BoardFeedRecord): BoardFeedItem {
  return {
    sequence: row.sequence.toString(),
    action: row.action,
    fields: [...row.fields],
    issue: { id: row.issueId, key: `${boardKey}-${row.issueNumber}`, archived: row.issueArchived },
    actor: row.actorUserId === null ? null : { userId: row.actorUserId, name: row.actorName ?? "" },
    origin: row.origin,
    client: boardClientDisplayName(row.clientLabel),
    subject: null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toBoardWorkSummaryDto(result: BoardWorkSummaryResult): BoardWorkSummary {
  const { summary } = result;
  return {
    snapshotAt: summary.snapshotAt.toISOString(),
    work: summary.work.status === "ok"
      ? { status: "ok", inProgressLastViaToken: summary.work.inProgressLastViaToken, awaitingInput: summary.work.awaitingInput }
      : { status: "error", code: "BOARD_SUMMARY_TIMEOUT" },
    pullRequests: result.pullRequests.status === "ok"
      ? { status: "ok", withOpenPrs: result.pullRequests.withOpenPrs, withFailingChecks: result.pullRequests.withFailingChecks }
      : result.pullRequests.status === "error" ? { status: "error", code: "BOARD_SUMMARY_TIMEOUT" } : { status: "not_applicable" },
  };
}
