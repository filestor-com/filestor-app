import { useCallback } from "react";
import { useFileActions, useNotesActions } from "@/lib/hooks";
import { ApiError } from "@/lib/api-error";
import type { StorageRoot } from "@/lib/api";
import type { NoteIndexEntry, NoteKind } from "@/lib/notes/types";
import { identityTicket } from "@/lib/identity-epoch";
import { useNotesLocationCommands } from "./use-notes-location";
import { ensureMarkdownExt, noteNameError, splitTargetPath } from "@/lib/notes/path";
import { BOARD_FOLDER, DRAWING_FOLDER, CALENDAR_FOLDER } from "@/lib/notes/kind";
import { emptyBoard } from "@/lib/notes/board";
import { emptyDrawing } from "@/lib/notes/drawing";
import { emptyCalendar } from "@/lib/notes/calendar";
import { dailyRelPath } from "@/lib/notes/daily";
import { useErrorNotice } from "@/lib/use-decision-request";
import { ensureFolders } from "@/lib/notes/ensure-folders";

/** Create notes, typed documents, folders and daily notes; a failure is left
 *  in `error` for the View's `ErrorBanner`. */
export function useNoteCreation({ root, rootId, notes, journalFolder, canEdit }: {
  root: StorageRoot | null;
  rootId: string | null;
  notes: NoteIndexEntry[];
  journalFolder: string;
  canEdit: boolean;
}) {
  const { error, setError, dismissError } = useErrorNotice();
  const files = useFileActions();
  const actions = useNotesActions();
  // A created note opens through its URL (§ 4.2).
  const { openNote } = useNotesLocationCommands();
  const refreshGraphNow = useCallback(async () => {
    if (rootId) await actions.refreshGraph(rootId);
  }, [rootId, actions]);
  const errMsg = (error: unknown) => error instanceof ApiError ? error.message : "Operation failed";

  const createNoteAt = useCallback(
    async (parentPath: string, rawTarget: string) => {
      if (!root || !canEdit) return;
      // A target may be nested (e.g. a "[[ideas/Plan]]" missing link, or a
      // user typing "ideas/Plan" into the new-note prompt). The create API
      // rejects "/" in a name, so split into intermediate folders + basename
      // and create the folders first.
      const problem = noteNameError(rawTarget);
      if (problem) return setError(problem);
      const { folders, name: baseName } = splitTargetPath(rawTarget);
      setError(null);
      const ticket = identityTicket();
      const name = ensureMarkdownExt(baseName);
      try {
        const dir = await ensureFolders(files.create, parentPath, folders, files.info);
        if (!ticket.current()) return;
        const entry = await files.create({ parentPath: dir, name, type: "file" });
        if (!ticket.current()) return;
        await refreshGraphNow();
        if (!ticket.current()) return;
        // A freshly created note is empty, so it's always a plain note — even
        // when created inside Boards//Calendar/ (it carries no kind marker yet).
        openNote({
          path: entry.path,
          title: name.replace(/\.(md|markdown)$/i, ""),
          rootId: root.id,
          kind: "note",
        });
      } catch (e) {
        if (ticket.current()) setError(errMsg(e));
      }
    },
    [root, canEdit, openNote, refreshGraphNow, files, setError],
  );

  // Create a typed document in its conventional folder (`Boards/`, `Drawings/`,
  // or `Calendar/`) under the vault root, seed it with an empty template, and
  // open it as a tab. The template carries no `title:` frontmatter, so the tab
  // title is the filename — renaming the note (sidebar "Rename…") renames the tab.
  const createDoc = useCallback(
    async (kind: Exclude<NoteKind, "note">, rawName: string) => {
      const [folder, body] = kind === "board" ? [BOARD_FOLDER, emptyBoard()]
        : kind === "drawing" ? [DRAWING_FOLDER, emptyDrawing()] : [CALENDAR_FOLDER, emptyCalendar()];
      if (!root) return;
      const baseName = rawName.trim();
      if (!baseName) return;
      setError(null);
      const ticket = identityTicket();
      const name = ensureMarkdownExt(baseName);
      try {
        const dir = await ensureFolders(files.create, root.path, [folder], files.info);
        if (!ticket.current()) return;
        const entry = await files.create({ parentPath: dir, name, type: "file" });
        if (!ticket.current()) return;
        await files.updateText(entry.path, body);
        if (!ticket.current()) return;
        await refreshGraphNow();
        if (!ticket.current()) return;
        openNote({ path: entry.path, title: name.replace(/\.(md|markdown)$/i, ""), rootId: root.id, kind });
      } catch (e) {
        if (ticket.current()) setError(errMsg(e));
      }
    },
    [root, openNote, refreshGraphNow, files, setError],
  );

  const createFolder = useCallback(
    async (parentPath: string, name: string) => {
      if (!name?.trim()) return;
      setError(null);
      try {
        await files.create({ parentPath, name: name.trim(), type: "directory" });
        // Empty folders are first-class in the vault graph now, so just
        // refresh and the new (empty) folder shows up in the sidebar — no
        // forced "create a note inside it" prompt.
        await refreshGraphNow();
      } catch (e) {
        setError(errMsg(e));
      }
    },
    [refreshGraphNow, files, setError],
  );

  /** Path of an existing daily note for `date`, or null. */
  const dailyNotePathFor = useCallback(
    (date: Date) => {
      const rel = dailyRelPath(journalFolder, date);
      return notes.find((n) => n.relPath === rel)?.path ?? null;
    },
    [journalFolder, notes],
  );

  /** Resolve a daily note's path, creating the note (and its folder) if it
   *  doesn't exist yet. Returns null when missing and the user can't create. */
  const ensureDailyNote = useCallback(
    async (date: Date): Promise<string | null> => {
      const existing = dailyNotePathFor(date);
      if (existing || !root || !canEdit) return existing;
      const { folders, name } = splitTargetPath(dailyRelPath(journalFolder, date));
      const ticket = identityTicket();
      try {
        const dir = await ensureFolders(files.create, root.path, folders, files.info);
        if (!ticket.current()) return null;
        const entry = await files.create({ parentPath: dir, name: ensureMarkdownExt(name), type: "file" });
        if (!ticket.current()) return null;
        await refreshGraphNow();
        return ticket.current() ? entry.path : null;
      } catch (e) {
        if (ticket.current()) setError(errMsg(e));
        return null;
      }
    },
    [dailyNotePathFor, root, canEdit, journalFolder, refreshGraphNow, files, setError],
  );

  return { createNoteAt, createDoc, createFolder, dailyNotePathFor, ensureDailyNote, error, dismissError };
}
