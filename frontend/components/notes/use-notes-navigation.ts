import { useCallback } from "react";
import { identityTicket } from "@/lib/identity-epoch";
import type { NoteKind } from "@/lib/notes/types";
import { useNotesLocationCommands } from "./use-notes-location";

/**
 * Opening notes from inside the Notes page — links between notes, the
 * graph, backlinks and the daily-notes views. Each opens the note
 * through its URL (`useNotesLocationCommands`), with its kind read first, so
 * a plain note under `Boards/` never opens in the board editor.
 */
export function useNotesNavigation(
  currentRootId: string | null,
  resolveKind: (path: string) => Promise<NoteKind>,
  titleForPath: (path: string) => string,
  ensureDailyNote: (date: Date) => Promise<string | null>,
) {
  const { openNote } = useNotesLocationCommands();
  const open = useCallback(async (rootId: string, path: string, title: string) => {
    const ticket = identityTicket();
    const kind = await resolveKind(path);
    if (!ticket.current()) return;
    openNote({ path, title, rootId, kind });
  }, [openNote, resolveKind]);

  const openByPath = useCallback(
    (path: string) => {
      if (!currentRootId) return;
      void open(currentRootId, path, titleForPath(path));
    },
    [currentRootId, open, titleForPath],
  );

  /** Calendar day click: open that day's note in the note tabs. */
  const openDailyNote = useCallback(
    async (date: Date) => {
      const ticket = identityTicket();
      const rootId = currentRootId;
      const path = await ensureDailyNote(date);
      if (!path || !rootId || !ticket.current()) return;
      await open(rootId, path, titleForPath(path));
    },
    [ensureDailyNote, currentRootId, open, titleForPath],
  );

  return { openByPath, openDailyNote };
}
