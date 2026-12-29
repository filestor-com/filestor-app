import { useEffect, useMemo, useState } from "react";
import { ApiError } from "@/lib/api-error";
import type { StorageRoot } from "@/lib/api";
import { useFileActions, useNotesActions, useNotesGraph, useRoots } from "@/lib/hooks";
import { findOwningRoot } from "@/lib/roots";
import { identityTicket } from "@/lib/identity-epoch";
import {
  joinRootRelative,
  writePendingNoteAttach,
  type AttachFileRef,
} from "@/lib/notes/attach";
import { isBoardNote } from "@/lib/notes/board";
import { isCalendarNote } from "@/lib/notes/calendar";
import { isDrawingNote } from "@/lib/notes/drawing";
import { noteKindForRelPath } from "@/lib/notes/kind";
import { ensureMarkdownExt } from "@/lib/notes/path";
import { useNotesStore } from "@/lib/notes/store";
import type { NoteKind } from "@/lib/notes/types";

type NoteChoice = {
  path: string;
  title: string;
  relPath: string;
  rootId: string;
};

/** Cap parallel full-body reads while confirming Boards/Drawings/Calendar markers. */
const KIND_SCAN_CONCURRENCY = 4;

/** Folder convention is only a candidate — confirm with `kind:` frontmatter. */
function confirmedKind(candidate: NoteKind, text: string): NoteKind {
  if (candidate === "note") return "note";
  if (candidate === "board") return isBoardNote(text) ? "board" : "note";
  if (candidate === "drawing") return isDrawingNote(text) ? "drawing" : "note";
  return isCalendarNote(text) ? "calendar" : "note";
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      await fn(items[i]);
    }
  });
  await Promise.all(workers);
}

/** Own the chooser data and the create → durable handoff → rollback workflow. */
export function useAttachToNote(open: boolean, files: AttachFileRef[], onStarted: () => void) {
  const fileActions = useFileActions();
  const notesActions = useNotesActions();
  const { data: roots } = useRoots();
  const owningRoot: StorageRoot | null = useMemo(() => {
    if (!files.length || !roots?.length) return null;
    return findOwningRoot(roots, files[0].path) ?? null;
  }, [files, roots]);

  const { data: graphData, isLoading: graphLoading } = useNotesGraph(owningRoot?.id ?? null);
  const openTabs = useNotesStore((s) => s.openTabs);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<NoteChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  /** Root-relative folder for Create & attach (`""` = vault root). */
  const [createFolderRel, setCreateFolderRel] = useState("");
  /** Paths confirmed as typed docs (board/drawing/calendar) via frontmatter. */
  const [typedPaths, setTypedPaths] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelected(null);
    setError(null);
    setBusy(false);
    setCreating(false);
    setNewName("");
    setCreateFolderRel("");
    setTypedPaths(new Set());
  }, [open]);

  // Path under Boards/Drawings/Calendar is only a candidate — confirm kind: marker.
  // Reuses the workspace `note-content` cache and caps concurrency. Candidates stay
  // listed until confirmed typed so Boards-only vaults never flash an empty list;
  // the Notes handoff still rejects a typed destination if one slips through.
  useEffect(() => {
    if (!open || !graphData?.notes) return;
    let cancelled = false;
    const candidates = graphData.notes.filter((n) => noteKindForRelPath(n.relPath) !== "note");
    setTypedPaths(new Set());
    if (candidates.length === 0) return;

    void mapPool(candidates, KIND_SCAN_CONCURRENCY, async (n) => {
      let kind: NoteKind = "note";
      try {
        const text = await notesActions.noteText(n.path);
        kind = confirmedKind(noteKindForRelPath(n.relPath), text);
      } catch {
        // Unreadable → treat as plain note (same as NotesWorkspace.resolveKind).
        kind = "note";
      }
      if (cancelled || kind === "note") return;
      setTypedPaths((prev) => {
        if (prev.has(n.path)) return prev;
        const next = new Set(prev);
        next.add(n.path);
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [open, graphData, notesActions]);

  const notes: NoteChoice[] = useMemo(() => {
    if (!graphData?.notes || !owningRoot) return [];
    // Show candidates immediately; drop only after frontmatter confirms typed.
    return graphData.notes
      .filter((n) => !typedPaths.has(n.path))
      .map((n) => ({
        path: n.path,
        title: n.title,
        relPath: n.relPath,
        rootId: owningRoot.id,
      }));
  }, [graphData, owningRoot, typedPaths]);

  /** Open Notes tabs in this vault — pin to the top of the chooser. */
  const pinnedPaths = useMemo(() => {
    if (!owningRoot) return new Set<string>();
    return new Set(
      openTabs.filter((t) => t.rootId === owningRoot.id && t.kind !== "board" && t.kind !== "drawing" && t.kind !== "calendar").map((t) => t.path),
    );
  }, [openTabs, owningRoot]);

  // Drop selection if the kind scan later confirms it as a typed doc.
  useEffect(() => {
    if (selected && typedPaths.has(selected.path)) setSelected(null);
  }, [selected, typedPaths]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? notes
      : notes.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.relPath.toLowerCase().includes(q),
        );
    return list.slice().sort((a, b) => {
      const aPin = pinnedPaths.has(a.path) ? 0 : 1;
      const bPin = pinnedPaths.has(b.path) ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      return a.title.localeCompare(b.title);
    });
  }, [notes, query, pinnedPaths]);

  const attachTo = async (note: NoteChoice): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      // Sole self-destination would navigate and insert nothing — refuse early.
      // Multi-select may still attach the other files into this note.
      const attachable = files.filter((f) => f.path !== note.path);
      if (attachable.length === 0) {
        throw new Error("Can’t attach a note to itself. Pick a different destination, or select other files.");
      }
      const written = writePendingNoteAttach({
        notePath: note.path,
        noteRootId: note.rootId,
        noteTitle: note.title,
        files: attachable,
      });
      if (!written) {
        throw new Error("Couldn’t save the attach handoff (browser storage blocked). Try again, or attach from Notes.");
      }
      onStarted();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start attach");
      setBusy(false);
      return false;
    }
  };

  const createAndAttach = async () => {
    if (!owningRoot || !newName.trim()) return;
    setBusy(true);
    setError(null);
    let createdPath: string | null = null;
    // A note created for one identity is never handed off to — or rolled
    // back by — the next one's session (Appendix A, Identity).
    const ticket = identityTicket();
    try {
      const name = ensureMarkdownExt(newName.trim());
      const folderRel = createFolderRel.replace(/^\/+|\/+$/g, "");
      const relPath = folderRel ? `${folderRel}/${name}` : name;
      // Soft refuse when the graph already lists this note under the chosen
      // folder — exclusive create is the real safety net against races.
      const collision = graphData?.notes?.some((n) => n.relPath === relPath);
      if (collision) {
        throw new Error("A note with that name already exists. Pick it from the list instead.");
      }
      const parentPath = joinRootRelative(owningRoot.path, folderRel);
      const entry = await fileActions.create({
        parentPath,
        name,
        type: "file",
        exclusive: true,
      });
      // Only set after exclusive create succeeds — rollback delete is safe only
      // for an object this flow just created (never for a pre-existing note).
      createdPath = entry.path;
      if (!ticket.current()) return;
      const started = await attachTo({
        path: entry.path,
        title: name.replace(/\.md$/i, "").replace(/\.markdown$/i, ""),
        relPath,
        rootId: owningRoot.id,
      });
      if (!started && createdPath) {
        try {
          await fileActions.deleteEntry({ path: createdPath });
        } catch {
          /* best-effort rollback of the empty stub we created */
        }
      }
    } catch (e) {
      if (!ticket.current()) return;
      if (createdPath) {
        try {
          await fileActions.deleteEntry({ path: createdPath });
        } catch {
          /* best-effort rollback of the empty stub we created */
        }
      }
      if (e instanceof ApiError && e.status === 409) {
        setError("A note with that name already exists. Pick it from the list instead.");
      } else {
        setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Could not create note");
      }
      setBusy(false);
    }
  };

  const listingBusy = graphLoading;

  return { owningRoot, query, setQuery, selected, setSelected, busy, error,
    creating, setCreating, newName, setNewName, createFolderRel, setCreateFolderRel,
    filtered, pinnedPaths, listingBusy, attachTo, createAndAttach };
}
