"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { BoardIssue } from "@filestor/shared/boards";
import { isAccessLost, useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardIssueQuery, type BoardListFilters } from "@/lib/board/filters";
import { retryBoardRead, type BoardLoadStatus } from "./use-board-directory";
import { boardColumnKey, boardKey } from "./board-query-keys";

export interface BoardColumnModel {
  readonly status: BoardLoadStatus;
  readonly items: readonly BoardIssue[];
  /** Authorized total for this state and the other filters. */
  readonly total: number | null;
  /** Whether every page is loaded, so the last card is the column's end. */
  readonly complete: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  loadMore(): void;
  retry(): void;
}

/**
 * One column of the board layout (docs/design/board-native-ui.md §
 * Commands): its own pages and total for one board state (by ID,
 * docs/design/board-custom-states.md), so the first screen never loads
 * every card and each column has Load more.
 */
export function useBoardColumn(boardId: string, stateId: string, filters: BoardListFilters): BoardColumnModel {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const query = useInfiniteQuery({
    queryKey: boardColumnKey(identity, boardId, stateId, filters),
    queryFn: ({ pageParam, signal }) => boards.issues(boardId, boardIssueQuery({ ...filters, stateIds: [stateId] }, pageParam), signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: identity.userId !== null && identity.role !== null,
    retry: retryBoardRead,
  });
  // Lost access (403/404 on a refetch or Load more) never shows what was
  // cached: the column empties and the board is read again, so the page
  // reports it unavailable.
  const lost = isAccessLost(query.error);
  const client = useQueryClient();
  useEffect(() => {
    if (lost) void client.invalidateQueries({ queryKey: boardKey(identity, boardId), exact: true });
  }, [boardId, client, identity, lost]);
  const data = lost ? undefined : query.data;
  const items = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data]);
  const { fetchNextPage, hasNextPage, isFetchingNextPage, refetch } = query;
  return {
    status: data ? "ready" : query.isError ? "error" : "loading",
    items,
    total: data?.pages[0]?.total ?? null,
    complete: data !== undefined && !hasNextPage,
    hasMore: hasNextPage,
    loadingMore: isFetchingNextPage,
    loadMore: useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [fetchNextPage, hasNextPage, isFetchingNextPage]),
    retry: useCallback(() => { void refetch(); }, [refetch]),
  };
}
