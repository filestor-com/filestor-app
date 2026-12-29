"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { GitHubBinding } from "@filestor/shared/board-github";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardKey } from "./board-query-keys";
import { retryBoardRead, type BoardLoadStatus } from "./use-board-directory";

export interface BoardGitHubLinksModel {
  /** The repositories linked to the board, unlinked ones left out. */
  readonly bindings: readonly GitHubBinding[];
  readonly status: BoardLoadStatus;
  retry(): void;
}

/**
 * The GitHub repositories linked to a board, read-only
 * (docs/design/board-github-imports-removed.md, PR 1). Nothing is read until
 * the panel opens. Managers only: the list is a manage read.
 */
export function useBoardGitHubLinks(boardId: string, enabled: boolean): BoardGitHubLinksModel {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const key = useMemo(() => [...boardKey(identity, boardId), "githubBindings"] as const, [identity, boardId]);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => boards.githubBindings(boardId, signal),
    enabled: enabled && identity.userId !== null,
    retry: retryBoardRead,
  });
  return {
    bindings: (query.data?.items ?? []).filter((binding) => binding.status !== "unlinked"),
    status: query.data ? "ready" : query.isError ? "error" : "loading",
    retry: () => { void query.refetch(); },
  };
}
