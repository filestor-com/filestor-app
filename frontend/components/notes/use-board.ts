"use client";

import { useCallback } from "react";
import { type Board, type BoardCard, parseBoard, serializeBoard } from "@/lib/notes/board";
import { useNoteDocument } from "./use-note-document";

const SAVE_DELAY_MS = 700;

// View model: cards and columns carry a stable runtime id so React keys survive
// reorder/insert/delete (index keys bled uncontrolled inputs — e.g. a removed
// column left stale titles in the remaining header inputs). Ids live only in
// memory; serialization strips them, so the markdown round-trip is unchanged.
type CardVM = BoardCard & { id: string };
export interface ColumnVM {
  id: string;
  title: string;
  cards: CardVM[];
}
interface BoardVM {
  frontmatter: string;
  columns: ColumnVM[];
}

let idSeq = 0;
export const nextId = () => `bc${idSeq++}`;

function withIds(board: Board): BoardVM {
  return {
    frontmatter: board.frontmatter,
    columns: board.columns.map((c) => ({
      id: nextId(),
      title: c.title,
      cards: c.cards.map((cd) => ({ id: nextId(), ...cd })),
    })),
  };
}

function toBoard(vm: BoardVM): Board {
  return {
    frontmatter: vm.frontmatter,
    columns: vm.columns.map((c) => ({ title: c.title, cards: c.cards.map(({ text, done }) => ({ text, done })) })),
  };
}

/** One path-scoped editor instance; the view keys it by path so old save
 * completions cannot change the new editor's loading/error state. Its load
 * and save are `useNoteDocument`'s (§ 5.4). */
export function useBoard({ path, canEdit, onChanged }: {
  path: string; canEdit: boolean; onChanged: () => void;
}) {
  const { doc: board, getDoc, loadState, update, saveState, saveError, isDirty, unsavedText } = useNoteDocument<BoardVM>({
    path,
    canEdit,
    onChanged,
    saveDelayMs: SAVE_DELAY_MS,
    parse: parseBoardVM,
    serialize: serializeBoardVM,
  });

  const updateColumns = useCallback(
    (fn: (cols: ColumnVM[]) => ColumnVM[]) => {
      const prev = getDoc();
      if (!prev) return;
      update({ ...prev, columns: fn(prev.columns) });
    },
    [getDoc, update],
  );

  return { board, loadState, saveState, saveError, isDirty, unsavedText, updateColumns };
}

const parseBoardVM = (text: string): BoardVM => withIds(parseBoard(text));
const serializeBoardVM = (vm: BoardVM): string => serializeBoard(toBoard(vm));
