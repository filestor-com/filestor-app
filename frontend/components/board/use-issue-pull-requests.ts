"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BoardIssuePullRequestList } from "@filestor/shared/board-github";
import { isAccessLost, useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardIssueKey, boardIssuesPrefix, boardKey } from "./board-query-keys";
import { retryBoardRead, type BoardLoadStatus } from "./use-board-directory";
import { useIdempotentCommand, type IdempotentCommand } from "./use-idempotent-command";
import { SYNC_REFRESH_MS } from "./board-sync-refresh";

export interface IssuePullRequestsModel {
  /** The list read was refused: the issue is no longer readable. */
  readonly accessLost: boolean;
  readonly list: BoardIssuePullRequestList | null;
  readonly status: BoardLoadStatus;
  /** When the snapshot was taken: the oldest family verification listed. */
  readonly snapshotAt: string | null;
  retry(): void;
  /** Hide pull request (managers): removes it from this board; GitHub is unchanged. */
  readonly hide: IdempotentCommand<string>;
}

/**
 * A board issue's linked pull requests, named by its key (PRLINK L2,
 * docs/design/board-github-pr-links.md; board-work-tracking.md § 3.10, § 6):
 * the list read and Hide pull request. Keyed under the issue,
 * so identity and board changes drop it with the issue; a hide refreshes
 * every issue read of the board (cards, rollups and summary counts) and its
 * feed, since it may have been linked from several issues.
 */
export function useIssuePullRequests(boardId: string, issueId: string,
  /** The board links a repository's pull requests (the issue's rollup is non-null). */
  enabled: boolean): IssuePullRequestsModel {
  const identity = useWorkspaceIdentity();
  const client = useQueryClient();
  const boards = useBoardActions();
  const issueKey = useMemo(() => boardIssueKey(identity, boardId, issueId), [identity, boardId, issueId]);
  const listKey = useMemo(() => [...issueKey, "pullRequests"] as const, [issueKey]);

  const query = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => boards.issuePullRequests(boardId, issueId, signal),
    enabled: enabled && identity.userId !== null,
    retry: retryBoardRead,
    // A board issue's pull requests follow GitHub with the issue (PRLINK L2).
    refetchInterval: enabled ? SYNC_REFRESH_MS : false,
  });

  const hide = useIdempotentCommand(
    (prId: string, key: string) => boards.hidePullRequest(boardId, prId, key),
    (_result, prId) => {
      // The confirmed hide removes the row at once, whether or not the
      // refresh below succeeds.
      client.setQueryData<BoardIssuePullRequestList>(listKey, (data) => data && { ...data, items: data.items.filter((pr) => pr.id !== prId) });
      void client.invalidateQueries({ queryKey: boardIssuesPrefix(identity, boardId) });
    },
    { onFailure: () => { void client.invalidateQueries({ queryKey: listKey }); } },
  );

  const lost = isAccessLost(query.error);
  useEffect(() => {
    if (lost) {
      client.removeQueries({ queryKey: listKey });
      void client.invalidateQueries({ queryKey: issueKey, exact: true });
      void client.invalidateQueries({ queryKey: boardKey(identity, boardId), exact: true });
    }
  }, [lost, client, listKey, issueKey, identity, boardId]);

  const retry = useCallback(() => { void query.refetch(); }, [query]);
  const list = lost ? null : query.data ?? null;
  const snapshotAt = useMemo(() => {
    let oldest: string | null = null;
    for (const pr of list?.items ?? []) {
      for (const family of Object.values(pr.freshness)) {
        if (family && (oldest === null || family.verifiedAt < oldest)) oldest = family.verifiedAt;
      }
    }
    return oldest;
  }, [list]);
  return {
    accessLost: lost,
    list,
    status: query.data ? "ready" : query.isError ? "error" : "loading",
    snapshotAt,
    retry,
    hide,
  };
}
