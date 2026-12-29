"use client";

import { useCallback, useMemo } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Board, BoardActivity, BoardComment, BoardIssue } from "@filestor/shared/boards";
import { isAccessLost, useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { mergeIssue } from "@/lib/board/revisions";
import { boardIssueKey, boardIssuesPrefix, boardKey } from "./board-query-keys";
import { retryBoardRead, type BoardLoadStatus } from "./use-board-directory";
import { useIdempotentCommand, type IdempotentCommand } from "./use-idempotent-command";
import { issueSyncInterval } from "./board-sync-refresh";

export interface ArchiveInput {
  archived: boolean;
  expectedArchiveRev: string;
}

export interface BoardIssueModel {
  /** `notFound` covers unknown, unreadable and foreign issues alike, and
   *  then nothing cached (title, body, comments) is shown. */
  readonly status: BoardLoadStatus | "notFound";
  readonly board: Board | null;
  readonly issue: BoardIssue | null;
  retry(): void;
  /** Applies an answer field by field (an older revision never wins) and
   *  marks the board's lists stale. */
  applyIssue(issue: BoardIssue): void;
  refetchIssue(): void;
  readonly comments: readonly BoardComment[];
  readonly commentsStatus: BoardLoadStatus;
  readonly moreComments: boolean;
  loadMoreComments(): void;
  /** Loads further comment pages until `commentId` is among them; false
   *  when it isn't there or a page couldn't be read. */
  revealComment(commentId: string): Promise<boolean>;
  refetchComments(): void;
  readonly activity: readonly BoardActivity[];
  readonly activityStatus: BoardLoadStatus;
  readonly moreActivity: boolean;
  loadMoreActivity(): void;
  /** Archive or restore, guarded by the archive revision captured when it
   *  was submitted, so a resend after a lost answer sends the same request. */
  readonly archive: IdempotentCommand<ArchiveInput>;
  setArchived(archived: boolean): void;
  retryComments(): void;
  retryActivity(): void;
}

/**
 * One issue's page (docs/design/board-native-ui.md § Navigation, Commands):
 * the board (capabilities), the issue, its comments and its content-free
 * activity, each keyed by identity, board and issue.
 */
export function useBoardIssue(boardId: string, issueId: string): BoardIssueModel {
  const identity = useWorkspaceIdentity();
  const client = useQueryClient();
  const boards = useBoardActions();
  const enabled = identity.userId !== null && identity.role !== null;
  const issueKey = useMemo(() => boardIssueKey(identity, boardId, issueId), [identity, boardId, issueId]);

  const boardQuery = useQuery({ queryKey: boardKey(identity, boardId), queryFn: ({ signal }) => boards.get(boardId, signal), enabled, retry: retryBoardRead });
  // A background read can start before a save and land after it: merge it
  // field by field, so an older revision never replaces a newer cached one.
  const issueQuery = useQuery({
    queryKey: issueKey,
    queryFn: async ({ signal }) => {
      const fresh = await boards.issue(boardId, issueId, signal);
      // Read the cache when the answer lands, not when the read started.
      return mergeIssue(client.getQueryData<BoardIssue>(issueKey), fresh);
    },
    enabled,
    retry: retryBoardRead,
    // An issue whose pull requests follow GitHub is read again while shown (PRLINK L2).
    refetchInterval: issueSyncInterval,
  });
  const commentsQuery = useInfiniteQuery({
    queryKey: [...issueKey, "comments"],
    queryFn: ({ pageParam, signal }) => boards.comments(boardId, issueId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && issueQuery.data !== undefined,
    retry: retryBoardRead,
  });
  const activityQuery = useInfiniteQuery({
    queryKey: [...issueKey, "activity"],
    queryFn: ({ pageParam, signal }) => boards.issueActivity(boardId, issueId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && issueQuery.data !== undefined,
    retry: retryBoardRead,
  });

  // A refusal on any read of this issue (Load more comments or activity
  // included) means it is no longer readable: nothing cached shows.
  const lost = isAccessLost(boardQuery.error) || isAccessLost(issueQuery.error)
    || isAccessLost(commentsQuery.error) || isAccessLost(activityQuery.error);
  const applyIssue = useCallback((incoming: BoardIssue) => {
    client.setQueryData<BoardIssue>(issueKey, (cached) => mergeIssue(cached, incoming));
    void client.invalidateQueries({ queryKey: boardIssuesPrefix(identity, boardId), refetchType: "none" });
    void client.invalidateQueries({ queryKey: [...issueKey, "activity"] });
  }, [boardId, client, identity, issueKey]);
  const refetchIssue = useCallback(() => { void client.invalidateQueries({ queryKey: issueKey, exact: true }); }, [client, issueKey]);

  const archive = useIdempotentCommand(
    ({ archived, expectedArchiveRev }: ArchiveInput, key: string) => boards.setIssueArchived(boardId, issueId, archived, expectedArchiveRev, key),
    (issue) => applyIssue(issue),
    { onFailure: () => refetchIssue() },
  );

  const { fetchNextPage } = commentsQuery;
  const revealComment = useCallback(async (commentId: string) => {
    const loaded = (data: { pages: Array<{ items: BoardComment[] }> } | undefined) => data?.pages.some((p) => p.items.some((c) => c.id === commentId)) ?? false;
    // Read the cache, not this render's pages: an invalidation may already
    // have refreshed them.
    const read = () => client.getQueryData<{ pages: Array<{ items: BoardComment[]; nextCursor: string | null }> }>([...issueKey, "comments"]);
    let data = read();
    // Comments are bounded (BOARD_COMMENT_LIMIT), so this ends.
    while (!loaded(data) && data && data.pages.at(-1)?.nextCursor) {
      const before = data.pages.length;
      const result = await fetchNextPage();
      // A failed read, or one that didn't add a page: stop rather than loop.
      if (result.isError || !result.data || result.data.pages.length <= before) return loaded(result.data ?? data);
      data = result.data;
    }
    return loaded(data);
  }, [client, fetchNextPage, issueKey]);

  const status = lost ? "notFound" : issueQuery.data && boardQuery.data ? "ready" : issueQuery.isError || boardQuery.isError ? "error" : "loading";
  const page = <T,>(data: { pages: Array<{ items: T[] }> } | undefined) => data?.pages.flatMap((p) => p.items) ?? [];
  return {
    status,
    board: lost ? null : boardQuery.data ?? null,
    issue: lost ? null : issueQuery.data ?? null,
    retry: () => { void boardQuery.refetch(); void issueQuery.refetch(); },
    applyIssue,
    refetchIssue,
    comments: lost ? [] : page(commentsQuery.data),
    commentsStatus: commentsQuery.data ? "ready" : commentsQuery.isError ? "error" : "loading",
    moreComments: commentsQuery.hasNextPage,
    loadMoreComments: () => { if (commentsQuery.hasNextPage && !commentsQuery.isFetchingNextPage) void commentsQuery.fetchNextPage(); },
    revealComment,
    refetchComments: () => { void client.invalidateQueries({ queryKey: [...issueKey, "comments"] }); void client.invalidateQueries({ queryKey: [...issueKey, "activity"] }); },
    activity: lost ? [] : page(activityQuery.data),
    activityStatus: activityQuery.data ? "ready" : activityQuery.isError ? "error" : "loading",
    moreActivity: activityQuery.hasNextPage,
    loadMoreActivity: () => { if (activityQuery.hasNextPage && !activityQuery.isFetchingNextPage) void activityQuery.fetchNextPage(); },
    archive,
    setArchived: (archived) => {
      const current = client.getQueryData<BoardIssue>(issueKey);
      if (current) archive.submit({ archived, expectedArchiveRev: current.revisions.archive });
    },
    retryComments: () => { void commentsQuery.refetch(); },
    retryActivity: () => { void activityQuery.refetch(); },
  };
}
