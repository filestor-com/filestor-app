"use client";

import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { Board, BoardAssignee, BoardIssue, BoardIssuePage, CreateBoardIssueRequest } from "@filestor/shared/boards";
import { isAccessLost, useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardIssueQuery, type BoardListFilters } from "@/lib/board/filters";
import { retryBoardRead, type BoardLoadStatus } from "./use-board-directory";
import { boardColumnKey, boardIssuesPrefix, boardKey as boardQueryKey, boardListKey } from "./board-query-keys";
import { useBoardAssignees } from "./use-board-assignees";
import { useIdempotentCommand, type IdempotentCommand } from "./use-idempotent-command";
import { isStateMissing, useBoardLayoutRefresh } from "./use-board-layout";

/** `notFound` covers unknown, unreadable and foreign boards alike: the
 *  server answers all three with one 404, and nothing cached is shown. */
export type BoardStatus = BoardLoadStatus | "notFound";

/** After a create: the new issue, and whether the current filters and
 *  loaded pages show it (otherwise the view offers a way to it). */
export interface CreatedIssue {
  readonly issue: BoardIssue;
  readonly shown: boolean;
  /** True until the list has been read again: where it is isn't known yet. */
  readonly placing: boolean;
}

export interface BoardListModel {
  readonly boardStatus: BoardStatus;
  readonly board: Board | null;
  retryBoard(): void;
  readonly issueStatus: BoardLoadStatus;
  readonly issues: readonly BoardIssue[];
  /** Authorized total for the current filters; null until known. */
  readonly total: number | null;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  loadMore(): void;
  retryIssues(): void;
  /** Write-capable members by name, for editors; empty for viewers. */
  readonly assignees: readonly BoardAssignee[];
  readonly createIssue: IdempotentCommand<CreateBoardIssueRequest>;
  readonly created: CreatedIssue | null;
  dismissCreated(): void;
}

/**
 * One board's list layout (docs/design/board-native-ui.md § Commands and
 * states): the board, its issue pages for the URL's filters, the editors'
 * assignee options and Create issue. Queries are keyed by identity, board
 * and filters, so switching any of them never paints another's answer.
 * Until `viewReady` (the board's default view is known when the link names
 * no view), no issue page is read, so the board never shows unfiltered first.
 */
export function useBoardList(boardId: string, filters: BoardListFilters, { listLayout = true, viewReady = true }: { listLayout?: boolean; viewReady?: boolean } = {}): BoardListModel {
  const identity = useWorkspaceIdentity();
  const client = useQueryClient();
  const api = { boards: useBoardActions() };
  const enabled = identity.userId !== null && identity.role !== null;
  const boardKey = useMemo(() => boardQueryKey(identity, boardId), [identity, boardId]);
  const issuesPrefix = useMemo(() => boardIssuesPrefix(identity, boardId), [identity, boardId]);
  const issuesKey = useMemo(() => boardListKey(identity, boardId, filters), [identity, boardId, filters]);

  const boardQuery = useQuery({
    queryKey: boardKey,
    queryFn: ({ signal }) => api.boards.get(boardId, signal),
    enabled,
    retry: retryBoardRead,
  });
  const issuesQuery = useInfiniteQuery({
    queryKey: issuesKey,
    queryFn: ({ pageParam, signal }) => api.boards.issues(boardId, boardIssueQuery(filters, pageParam), signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    // The board layout reads its own column pages instead.
    enabled: enabled && listLayout && viewReady,
    retry: retryBoardRead,
  });
  const canWrite = boardQuery.data?.capabilities.write === true;
  const assignees = useBoardAssignees(boardId, canWrite);

  const lost = isAccessLost(boardQuery.error) || isAccessLost(issuesQuery.error);
  const boardStatus: BoardStatus = lost ? "notFound" : boardQuery.data ? "ready" : boardQuery.isError ? "error" : "loading";
  const issues = useMemo(() => issuesQuery.data?.pages.flatMap((page) => page.items) ?? [], [issuesQuery.data]);

  const [created, setCreated] = useState<CreatedIssue | null>(null);
  const refreshLayout = useBoardLayoutRefresh(boardId);
  const createIssue = useIdempotentCommand(
    (input: CreateBoardIssueRequest, key: string) => api.boards.createIssue(boardId, input, key),
    (issue) => {
      // Confirmed at once (the dialog closes, so the draft can't be sent
      // again); where it landed is known once the list has been read again.
      setCreated({ issue, shown: false, placing: true });
      void client.refetchQueries({ queryKey: issuesPrefix, type: "active" }).finally(() => {
        // Shown in the list, or in the column of its state on the board.
        const shown = [issuesKey, boardColumnKey(identity, boardId, issue.stateId, filters)].some((key) =>
          client.getQueryData<InfiniteData<BoardIssuePage>>(key)?.pages.some((page) => page.items.some((item) => item.id === issue.id)) ?? false);
        setCreated((current) => (current?.issue.id === issue.id ? { issue, shown, placing: false } : current));
      });
      void client.invalidateQueries({ queryKey: issuesPrefix, type: "inactive" });
    },
    // A Status a manager removed meanwhile: the dialog offers the current
    // states (docs/design/board-custom-states.md).
    { onFailure: (error) => { if (isStateMissing(error)) refreshLayout(); } },
  );

  const { fetchNextPage, hasNextPage, isFetchingNextPage } = issuesQuery;
  return {
    boardStatus,
    board: lost ? null : boardQuery.data ?? null,
    retryBoard: useCallback(() => { void boardQuery.refetch(); }, [boardQuery]),
    issueStatus: issuesQuery.data ? "ready" : issuesQuery.isError ? "error" : "loading",
    issues: lost ? [] : issues,
    total: issuesQuery.data?.pages[0]?.total ?? null,
    hasMore: hasNextPage,
    loadingMore: isFetchingNextPage,
    loadMore: useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [fetchNextPage, hasNextPage, isFetchingNextPage]),
    // Every issue query of this board (the list and the board's columns),
    // so a create applied without an answer shows up whichever layout is on.
    retryIssues: useCallback(() => { void client.invalidateQueries({ queryKey: issuesPrefix }); }, [client, issuesPrefix]),
    assignees,
    createIssue,
    created,
    dismissCreated: useCallback(() => setCreated(null), []),
  };
}
