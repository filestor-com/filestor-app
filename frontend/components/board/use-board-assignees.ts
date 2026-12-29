"use client";

import { useQuery } from "@tanstack/react-query";
import type { BoardAssignee } from "@filestor/shared/boards";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardKey } from "./board-query-keys";
import { retryBoardRead } from "./use-board-directory";

/** Assignee pages read for pickers and filters (50 each). */
const ASSIGNEE_PAGES = 40;

/** Write-capable members by name for a board's assignee picker and filter.
 *  Editors only (`canWrite`); viewers request nothing and get none. */
export function useBoardAssignees(boardId: string, canWrite: boolean): readonly BoardAssignee[] {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const query = useQuery({
    queryKey: [...boardKey(identity, boardId), "assignees"],
    // Every page (bounded), so members past the first 50 can be chosen.
    queryFn: async ({ signal }) => {
      const members: BoardAssignee[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < ASSIGNEE_PAGES; page++) {
        const result = await boards.assignees(boardId, { cursor }, signal);
        members.push(...result.items);
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return members;
    },
    enabled: identity.userId !== null && identity.role !== null && canWrite,
    retry: retryBoardRead,
    staleTime: 60_000,
  });
  return canWrite ? query.data ?? [] : [];
}
