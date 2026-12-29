"use client";

// Board lifecycle commands (docs/design/board-deletion.md, Native Board
// mockups P08–P10): archive, restore and delete, each with one request key
// per submission. Archive and restore refresh the board's queries; delete
// drops the board from the cache and refreshes the directory before
// `onDeleted` runs.
import { useQueryClient } from "@tanstack/react-query";
import type { Board } from "@filestor/shared/boards";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardKey, boardQueryPrefix } from "./board-query-keys";
import { useIdempotentCommand, type IdempotentCommand } from "./use-idempotent-command";

/** The board's settings revision the command was decided on. */
export interface BoardRevisionInput {
  expectedSettingsRev: string;
}

export interface BoardLifecycle {
  archive: IdempotentCommand<BoardRevisionInput>;
  restore: IdempotentCommand<BoardRevisionInput>;
  remove: IdempotentCommand<BoardRevisionInput>;
}

export function useBoardLifecycle(boardId: string, onDeleted: () => void): BoardLifecycle {
  const identity = useWorkspaceIdentity();
  const api = { boards: useBoardActions() };
  const client = useQueryClient();
  const refresh = (_board: Board) => { void client.invalidateQueries({ queryKey: boardQueryPrefix(identity) }); };
  // A definite refusal (a settings conflict, a board archived or restored
  // elsewhere) refetches the board, so the next attempt uses its current
  // revision (Codex review on #696).
  const refetchBoard = { onFailure: () => { void client.invalidateQueries({ queryKey: boardKey(identity, boardId) }); } };
  const archive = useIdempotentCommand(
    (input: BoardRevisionInput, key: string) => api.boards.setArchived(boardId, true, input.expectedSettingsRev, key), refresh, refetchBoard);
  const restore = useIdempotentCommand(
    (input: BoardRevisionInput, key: string) => api.boards.setArchived(boardId, false, input.expectedSettingsRev, key), refresh, refetchBoard);
  const remove = useIdempotentCommand(
    (input: BoardRevisionInput, key: string) => api.boards.remove(boardId, input.expectedSettingsRev, key),
    () => {
      client.removeQueries({ queryKey: boardKey(identity, boardId) });
      void client.invalidateQueries({ queryKey: [...boardQueryPrefix(identity), "directory"] });
      onDeleted();
    }, refetchBoard);
  return { archive, restore, remove };
}
