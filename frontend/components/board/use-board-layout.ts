"use client";

import { useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BoardDefaultView, BoardLayout, BoardState } from "@filestor/shared/boards";
import { ApiError } from "@/lib/api-error";
import { BUILT_IN_DEFAULT_VIEW } from "@/lib/board/default-view";
import { isAccessLost, useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardKey, boardLayoutKey } from "./board-query-keys";
import { retryBoardRead, type BoardLoadStatus } from "./use-board-directory";

export interface BoardLayoutModel {
  readonly status: BoardLoadStatus;
  /** The board's states in board order; null until read. */
  readonly states: readonly BoardState[] | null;
  /** The whole layout, its revision included; null until read. */
  readonly layout: BoardLayout | null;
  /** What the board's page shows when its link names no view: the
   *  layout's default view; the built-in one (no filters) when the layout
   *  can't be read, so the board still opens; null while it loads. */
  readonly defaultView: BoardDefaultView | null;
  retry(): void;
}

/**
 * The board's states (docs/design/board-custom-states.md): the columns,
 * the Status pickers and filter, and every state name come from here. A
 * lost access (403/404) shows no states and reads the board again, so the
 * page reports it unavailable.
 */
export function useBoardLayout(boardId: string): BoardLayoutModel {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: boardLayoutKey(identity, boardId),
    queryFn: ({ signal }) => boards.layout(boardId, signal),
    enabled: identity.userId !== null && identity.role !== null,
    retry: retryBoardRead,
  });
  const lost = isAccessLost(query.error);
  useEffect(() => {
    if (lost) void client.invalidateQueries({ queryKey: boardKey(identity, boardId), exact: true });
  }, [boardId, client, identity, lost]);
  const layout = lost ? null : query.data ?? null;
  const states = layout?.states ?? null;
  const { refetch } = query;
  const status: BoardLoadStatus = states ? "ready" : query.isError ? "error" : "loading";
  return {
    status,
    states,
    layout,
    defaultView: layout?.defaultView ?? (status === "error" ? BUILT_IN_DEFAULT_VIEW : null),
    retry: useCallback(() => { void refetch(); }, [refetch]),
  };
}

/** Whether a write was refused because it named a state a manager has
 *  removed since the layout was read. */
export function isStateMissing(error: unknown): boolean {
  return error instanceof ApiError && error.code === "BOARD_STATE_NOT_FOUND";
}

/** Reads the layout again, for a ViewModel whose write named a removed
 *  state (409 BOARD_STATE_NOT_FOUND: re-read it, per the design). */
export function useBoardLayoutRefresh(boardId: string): () => void {
  const identity = useWorkspaceIdentity();
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: boardLayoutKey(identity, boardId) });
  }, [boardId, client, identity]);
}
