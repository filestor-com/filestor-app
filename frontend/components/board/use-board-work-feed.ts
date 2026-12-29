"use client";

import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { BoardFeedItem } from "@filestor/shared/boards";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardIssuesPrefix } from "./board-query-keys";
import { retryBoardRead } from "./use-board-directory";

export interface WorkFeedModel {
  /** `empty` only after a successful empty first read. */
  readonly status: "loading" | "ready" | "empty" | "error";
  readonly items: readonly BoardFeedItem[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  /** A failed older page: loaded entries stay, with an inline Retry. */
  readonly moreFailed: boolean;
  loadMore(): void;
  retry(): void;
}

/**
 * The board's activity feed, newest first (docs/design/board-work-tracking.md
 * § 5.1, § 6, W3b). Under the board's issues prefix, so the reader's own
 * changes reread it; a board or workspace switch changes the key and
 * cancels the old read.
 */
export function useBoardWorkFeed(boardId: string, enabled: boolean, origin: BoardFeedItem["origin"] | null = null): WorkFeedModel {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const query = useInfiniteQuery({
    queryKey: [...boardIssuesPrefix(identity, boardId), "feed", origin],
    queryFn: ({ pageParam, signal }) => boards.activity(boardId, { origin: origin ?? undefined, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && identity.userId !== null && identity.role !== null,
    retry: retryBoardRead,
  });
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const status = query.data ? (items.length ? "ready" : "empty") : query.isError ? "error" : "loading";
  return {
    status,
    items,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    moreFailed: query.data !== undefined && query.isFetchNextPageError,
    loadMore: () => { if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage(); },
    retry: () => { void (query.data ? query.fetchNextPage() : query.refetch()); },
  };
}
