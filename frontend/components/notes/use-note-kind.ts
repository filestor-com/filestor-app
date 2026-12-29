import { useCallback } from "react";
import { useNotesActions } from "@/lib/hooks";
import { noteKindForPath } from "@/lib/notes/kind";
import { isBoardNote } from "@/lib/notes/board";
import { isDrawingNote } from "@/lib/notes/drawing";
import { isCalendarNote } from "@/lib/notes/calendar";
import type { NoteKind } from "@/lib/notes/types";

/** Folder conventions are candidates: confirm frontmatter through `readText`
 * (the shared note-content cache) before opening an editor that serializes a
 * typed document. Shared by Notes navigation, the Notes location and
 * Home's Jump back in, so a plain note under `Boards/` opens as a note,
 * never in the board editor. */
export async function resolveNoteKind(readText: (path: string) => Promise<string>, path: string, rootPath: string | null): Promise<NoteKind> {
  const candidate = noteKindForPath(path, rootPath);
  if (candidate === "note") return "note";
  try {
    const text = await readText(path);
    if (candidate === "board") return isBoardNote(text) ? "board" : "note";
    if (candidate === "drawing") return isDrawingNote(text) ? "drawing" : "note";
    return isCalendarNote(text) ? "calendar" : "note";
  } catch {
    return "note";
  }
}

export function useNoteKind(rootPath: string | null) {
  const notes = useNotesActions();
  return useCallback((path: string): Promise<NoteKind> => resolveNoteKind(notes.noteText, path, rootPath), [rootPath, notes]);
}
