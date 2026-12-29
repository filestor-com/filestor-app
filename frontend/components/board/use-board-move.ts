"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { BoardIssue, BoardIssuePage, MoveBoardIssueRequest } from "@filestor/shared/boards";
import { ApiError } from "@/lib/api-error";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { BOARD_STATE_LABELS, type BoardListFilters } from "@/lib/board/filters";
import { placeInColumn, type MoveTarget } from "@/lib/board/move";
import type { BoardColumnState } from "@/lib/board/states";
import { boardColumnKey, boardIssuesPrefix } from "./board-query-keys";
import { isStateMissing, useBoardLayoutRefresh } from "./use-board-layout";
import { useIdempotentCommand, type CommandStatus } from "./use-idempotent-command";

interface MoveInput {
  readonly issue: BoardIssue;
  readonly target: MoveTarget;
}

/** What the last move did, for the live region and the recovery actions. */
export type MoveOutcome =
  | { readonly kind: "moved"; readonly issueId: string; readonly message: string }
  | { readonly kind: "notMoved"; readonly issueId: string; readonly message: string };

/** Why a definite refusal left the card where it is. */
export function notMovedReason(error: unknown): string {
  const code = error instanceof ApiError ? error.code : null;
  switch (code) {
    case "BOARD_FIELD_CONFLICT": return "someone else changed it first";
    case "BOARD_ANCHOR_CHANGED": return "the card it was placed next to moved or was archived";
    case "BOARD_ORDER_DENSE": return "there's no room at that position; choose another one";
    case "BOARD_ISSUE_ARCHIVED": return "it was archived";
    case "BOARD_STATE_NOT_FOUND": return "that column was removed";
    case "BOARD_ARCHIVED": return "the board was archived";
    case "BOARD_BILLING_BLOCKED": case "SUBSCRIPTION_REQUIRED": return "changes are paused until billing is updated";
    default:
      if (error instanceof ApiError && error.status === 404) return "it is no longer available";
      if (error instanceof ApiError && error.status === 403) return "you can no longer change this board";
      return "the server refused the move";
  }
}

export interface BoardMoveModel {
  /** False while a move is unresolved: one move at a time. */
  readonly canMove: boolean;
  readonly status: CommandStatus;
  /** The issue whose move is unresolved, for "Checking whether … moved". */
  readonly pendingKey: string | null;
  readonly outcome: MoveOutcome | null;
  move(issue: BoardIssue, target: MoveTarget): void;
  checkAgain(): void;
  /** Reads every column again, ending an unconfirmed move. */
  refresh(): void;
  dismiss(): void;
}

/**
 * Moves a card (docs/design/board-native-ui.md § Commands): drag and the
 * Move menu call `move` with the same target. The card is placed at once
 * in the loaded columns, then every column is read again whatever the
 * answer, so a refused move shows the card where it actually is and says
 * why; nothing is retried automatically except resending a lost request
 * with its key. The target is a board state, sent by ID
 * (docs/design/board-custom-states.md); a state removed meanwhile rereads
 * the layout too.
 */
export function useBoardMove(boardId: string, filters: BoardListFilters, visibleStates: readonly BoardColumnState[]): BoardMoveModel {
  const identity = useWorkspaceIdentity();
  const client = useQueryClient();
  const boards = useBoardActions();
  const refreshLayout = useBoardLayoutRefresh(boardId);
  const [outcome, setOutcome] = useState<MoveOutcome | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const latest = useRef({ filters, visibleStates });
  latest.current = { filters, visibleStates };
  /** The columns as they were before the pending move's placement. */
  const before = useRef<Array<{ key: readonly unknown[]; data: InfiniteData<BoardIssuePage> | undefined }>>([]);

  const reread = useCallback(() => {
    void client.invalidateQueries({ queryKey: boardIssuesPrefix(identity, boardId) });
  }, [boardId, client, identity]);

  const command = useIdempotentCommand(
    ({ issue, target }: MoveInput, key: string) => {
      const body: MoveBoardIssueRequest = {
        stateId: target.state.id, beforeIssueId: target.beforeIssueId,
        expectedStateRev: issue.revisions.state, expectedOrderRev: issue.revisions.order,
      };
      return boards.moveIssue(boardId, issue.id, body, key);
    },
    (moved, { issue, target }) => {
      // The confirmed card (new revisions) replaces the placed one at once,
      // so a next move sent before the reread doesn't conflict with itself.
      for (const { key } of before.current) {
        client.setQueryData<InfiniteData<BoardIssuePage>>(key, (data) => data && ({
          ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => (item.id === moved.id ? moved : item)) })),
        }));
      }
      before.current = [];
      setPendingKey(null);
      const name = moved.stateId === target.state.id ? target.state.name : BOARD_STATE_LABELS[moved.state];
      setOutcome({ kind: "moved", issueId: issue.id, message: `Moved ${issue.key} to ${name}.` });
      reread();
    },
    {
      onFailure: (error, { issue }) => {
        // A definite refusal: the card goes back where it was, even if the
        // reread that follows fails.
        for (const { key, data } of before.current) client.setQueryData(key, data);
        before.current = [];
        setPendingKey(null);
        setOutcome({ kind: "notMoved", issueId: issue.id, message: `${issue.key} didn't move: ${notMovedReason(error)}.` });
        if (isStateMissing(error)) refreshLayout();
        reread();
      },
    },
  );

  const move = useCallback((issue: BoardIssue, target: MoveTarget) => {
    if (command.busy) return;
    const { filters: current, visibleStates: states } = latest.current;
    // Optimistic placement in the loaded columns this view shows.
    before.current = states.map((state) => {
      const key = boardColumnKey(identity, boardId, state.id, current);
      return { key, data: client.getQueryData<InfiniteData<BoardIssuePage>>(key) };
    });
    for (const state of states) {
      const key = boardColumnKey(identity, boardId, state.id, current);
      void client.cancelQueries({ queryKey: key });
      client.setQueryData<InfiniteData<BoardIssuePage>>(key, (data) => {
        if (!data) return data;
        const items = data.pages.flatMap((page) => page.items);
        const placed = placeInColumn({ state, items, complete: data.pages.at(-1)?.nextCursor === null }, issue, target);
        const delta = (state.id === target.state.id ? 1 : 0) - (state.id === issue.stateId ? 1 : 0);
        let offset = 0;
        const pages = data.pages.map((page, index) => {
          const last = index === data.pages.length - 1;
          const count = last ? placed.length - offset : page.items.length;
          const slice = placed.slice(offset, offset + count);
          offset += count;
          return { ...page, items: slice, total: page.total + delta };
        });
        return { ...data, pages };
      });
    }
    setOutcome(null);
    setPendingKey(issue.key);
    command.submit({ issue, target });
  }, [boardId, client, command, identity]);

  return useMemo(() => ({
    canMove: !command.busy,
    status: command.status,
    pendingKey,
    outcome,
    move,
    checkAgain: command.checkAgain,
    refresh: () => {
      command.reset();
      setPendingKey(null);
      setOutcome(null);
      reread();
    },
    dismiss: () => setOutcome(null),
  }), [command, move, outcome, pendingKey, reread]);
}
