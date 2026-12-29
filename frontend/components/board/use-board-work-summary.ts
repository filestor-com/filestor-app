"use client";

import { useQuery } from "@tanstack/react-query";
import type { BoardWorkSummary } from "@filestor/shared/boards";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardIssueQuery, type BoardListFilters } from "@/lib/board/filters";
import { boardIssuesPrefix } from "./board-query-keys";
import { retryBoardRead } from "./use-board-directory";

export interface WorkSummaryModel {
  /** `loading` keeps the placeholders; `error` is the whole request. */
  readonly status: "loading" | "ready" | "error";
  readonly summary: BoardWorkSummary | null;
  retry(): void;
}

/**
 * The work counts for the board's base filters (docs/design/
 * board-work-tracking.md § 5.2, W3b). The query lives under the board's
 * issues prefix, so a move, create or edit that rereads the issues rereads
 * the counts too. Retry refetches the whole endpoint with the same filters.
 */
export function useBoardWorkSummary(boardId: string, filters: BoardListFilters, enabled: boolean): WorkSummaryModel {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  // The count-defining filters aren't base filters (§ 5.2).
  const base = { ...filters, lastWorkedVia: null, awaitingInput: false, prRollup: null, sort: "rank" as const };
  const query = useQuery({
    queryKey: [...boardIssuesPrefix(identity, boardId), "work-summary", base],
    queryFn: ({ signal }) => boards.workSummary(boardId, boardIssueQuery(base, null), signal),
    enabled: enabled && identity.userId !== null && identity.role !== null,
    retry: retryBoardRead,
  });
  return {
    // A failed refetch is a failure even with older counts cached: stale
    // counts are never shown as current or clickable.
    status: query.isError ? "error" : query.data ? "ready" : "loading",
    summary: query.data ?? null,
    retry: () => { void query.refetch(); },
  };
}
