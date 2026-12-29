import { useCallback, useEffect, useRef, useState } from "react";
import { useFileActions } from "@/lib/hooks";
import type { StorageRoot } from "@/lib/api";
import { useNotesStore } from "@/lib/notes/store";
import { noteKindForPath } from "@/lib/notes/kind";
import { isBoardNote } from "@/lib/notes/board";
import { isDrawingNote } from "@/lib/notes/drawing";
import { isCalendarNote } from "@/lib/notes/calendar";
import { noteSaverScope } from "@/lib/notes/saver-registry";
import {
  clearPendingNoteAttach,
  peekPendingNoteAttach,
  writePendingNoteAttach,
  type AttachFileRef,
  type PendingNoteAttach,
} from "@/lib/notes/attach";
import { useErrorNotice } from "@/lib/use-decision-request";
import { useNotesLocationCommands } from "./use-notes-location";
import { identityEpoch, isCurrentIdentityEpoch } from "@/lib/identity-epoch";

/** Explorer → Notes "Attach to note…" handoff. Why a handoff was refused or
 *  deferred is left in `error` for the View's `ErrorBanner`. */
export function useNoteAttachHandoff(
  roots: StorageRoot[] | undefined,
  rootsLoading: boolean,
  rootsFetched: boolean,
) {
  const { error, setError, dismissError } = useErrorNotice();
  const files = useFileActions();
  // The identity this mount belongs to. Once another user or workspace has
  // signed in, the shell has cleared the handoff; nothing here may put the
  // previous identity's payload back (Appendix A, Identity).
  const epochRef = useRef(identityEpoch());
  const [registry] = useState(noteSaverScope);
  const rearmHandoff = useCallback((payload: Parameters<typeof writePendingNoteAttach>[0]) => {
    if (isCurrentIdentityEpoch(epochRef.current)) writePendingNoteAttach(payload);
  }, []);
  const { setViewMode } = useNotesStore();
  // The note opens through its URL, replacing the bare `/notes` the
  // handoff arrived at (§ 4.2).
  const { openNote } = useNotesLocationCommands();
  const openNoteRef = useRef(openNote);
  openNoteRef.current = openNote;
  /** One-shot Explorer→Notes attach payload waiting for NoteView to insert. */
  const [pendingAttach, setPendingAttach] = useState<{
    notePath: string;
    noteRootId: string;
    noteTitle?: string;
    files: AttachFileRef[];
    forceCopy?: boolean;
    caretAtEnd: boolean;
  } | null>(null);
  /** Full handoff still owed to NoteView — restored to sessionStorage on unmount
   *  (React Strict Mode remount / early navigate) until insert consumes it. */
  const handoffRef = useRef<PendingNoteAttach | null>(null);
  /** Survives roots-identity refetches in this mount so cleanup→restore→re-run
   *  does not insert the same Explorer handoff twice. Reset on remount (Strict Mode). */
  const appliedHandoffIdRef = useRef<string | null>(null);
  /** Mirrors pendingAttach so the roots effect can leave a durable sessionStorage
   *  copy alone while an in-memory handoff is still owed (load-failure retry). */
  const pendingAttachRef = useRef<typeof pendingAttach>(null);
  pendingAttachRef.current = pendingAttach;
  /** Set when insert/editor failure re-arms sessionStorage for a later remount —
   *  same-mount roots refetch must not clear that copy or re-apply it. */
  const retainedForRemountIdRef = useRef<string | null>(null);
  const missingRootWarnedRef = useRef(false);

  // Take ownership of Explorer "Attach to note…" handoff once roots have
  // loaded so folder-convention kind classification is not skipped. Clear
  // sessionStorage only after the destination vault is known; put the payload
  // back on cleanup if NoteView never consumed it — otherwise Strict Mode
  // remount drops the handoff.
  useEffect(() => {
    if (rootsLoading || !rootsFetched) return;

    const payload: PendingNoteAttach | null = peekPendingNoteAttach();
    if (!payload) return;

    const handoffId = [
      payload.noteRootId,
      payload.notePath,
      ...payload.files.map((f) => f.path),
    ].join("\0");
    // Roots refetch re-runs this effect; cleanup may have written the payload
    // back. Skip re-apply if we already handed off in this mount.
    if (appliedHandoffIdRef.current === handoffId) {
      // Keep sessionStorage while React still owes the insert, or when insert
      // failed and we retained for the next Notes mount. Clear otherwise.
      if (
        !pendingAttachRef.current
        && !handoffRef.current
        && retainedForRemountIdRef.current !== handoffId
      ) {
        clearPendingNoteAttach();
      }
      return;
    }

    const loadedRoots = (roots as StorageRoot[] | undefined) ?? [];
    const root = loadedRoots.find((r) => r.id === payload.noteRootId);
    if (!root) {
      // Leave sessionStorage intact so a later roots update can recover.
      if (!missingRootWarnedRef.current) {
        missingRootWarnedRef.current = true;
        setError(
          "Couldn’t resolve the destination vault for this attach yet. It will retry when storage roots finish loading.",
        );
      }
      return;
    }
    if (missingRootWarnedRef.current) {
      // The retry it promised is happening: drop the "will retry" notice.
      missingRootWarnedRef.current = false;
      setError(null);
    }

    clearPendingNoteAttach();
    handoffRef.current = payload;
    let cancelled = false;
    // False once this effect is cleaned up or another user or workspace has
    // signed in: nothing more reaches the (reset) Notes store or the page.
    const live = () => !cancelled && isCurrentIdentityEpoch(epochRef.current);

    const existing = useNotesStore
      .getState()
      .openTabs.find((t) => t.path === payload.notePath && t.rootId === payload.noteRootId);
    if (existing?.kind && existing.kind !== "note") {
      handoffRef.current = null;
      setError("Attach only works with Markdown notes (not boards, drawings, or calendars).");
      return;
    }

    const applyHandoff = () => {
      if (!live() || !handoffRef.current) return;
      appliedHandoffIdRef.current = handoffId;
      // Reading mode unmounts the editor — switch before NoteView waits on it.
      setViewMode("source");
      openNoteRef.current({
        path: payload.notePath,
        title: payload.noteTitle ?? payload.notePath.slice(payload.notePath.lastIndexOf("/") + 1),
        rootId: payload.noteRootId,
        kind: "note",
      }, { replace: true });
      setPendingAttach({
        notePath: payload.notePath,
        noteRootId: payload.noteRootId,
        noteTitle: payload.noteTitle,
        files: payload.files,
        forceCopy: payload.copyIntoAttachments,
        // Cross-route handoff always remounts CodeMirror (destroyed caret), so
        // append rather than inserting at document start.
        caretAtEnd: true,
      });
      // Keep handoffRef until NoteView consumes (or insert-fails) so Strict Mode
      // cleanup can re-arm sessionStorage while insert is still in flight.
    };

    const runHandoff = async () => {
      // Destination may still be flushing an unmount-triggered save from before
      // the Explorer round-trip. Await it so attach doesn't load a stale
      // note-content cache and overwrite the edit on remount autosave.
      const saved = await registry.flush(payload.notePath);
      if (!live() || !handoffRef.current) return;
      if (!saved) {
        handoffRef.current = null;
        setError(
          "Couldn’t save your latest changes on the destination note — attach canceled. Try again once it saves.",
        );
        return;
      }
      applyHandoff();
    };

    const candidate = noteKindForPath(payload.notePath, root.path);
    if (candidate === "note") {
      void runHandoff();
    } else {
      // Folder convention is only a candidate — confirm kind: frontmatter so a
      // plain note under Boards/Drawings/Calendar remains a valid destination.
      void files
        .content(payload.notePath, { inline: true })
        .then((r) => r.text())
        .then(async (text) => {
          if (!live()) return;
          const typed =
            (candidate === "board" && isBoardNote(text))
            || (candidate === "drawing" && isDrawingNote(text))
            || (candidate === "calendar" && isCalendarNote(text));
          if (typed) {
            handoffRef.current = null;
            setError("Attach only works with Markdown notes (not boards, drawings, or calendars).");
            return;
          }
          await runHandoff();
        })
        .catch(() => {
          if (!live()) return;
          // Transient read under Boards/Drawings/Calendar must not fall through
          // to "plain note" — inserting Markdown into a typed doc corrupts it.
          // Keep the handoff durable so a later remount can re-classify.
          rearmHandoff(payload);
          handoffRef.current = null;
          appliedHandoffIdRef.current = null;
          setError(
            "Couldn’t verify whether this destination is a board, drawing, or calendar note. Attach was saved — open Notes again to retry.",
          );
        });
    }

    return () => {
      cancelled = true;
      if (handoffRef.current) {
        rearmHandoff(handoffRef.current);
        handoffRef.current = null;
      }
    };
  }, [rootsLoading, rootsFetched, roots]);

  const consumeAttach = useCallback(() => {
    handoffRef.current = null;
    retainedForRemountIdRef.current = null;
    clearPendingNoteAttach();
    setPendingAttach(null);
  }, []);

  const retainAttachForLoadRetry = useCallback(() => {
    // Re-arm sessionStorage so leaving Notes still recovers, but keep
    // pendingAttach in React state so a later successful content load in
    // this same session can still insert (matches the deferred-retry alert).
    if (pendingAttach) {
      rearmHandoff({
        notePath: pendingAttach.notePath,
        noteRootId: pendingAttach.noteRootId,
        noteTitle: pendingAttach.noteTitle,
        files: pendingAttach.files,
        copyIntoAttachments: pendingAttach.forceCopy,
      });
    }
  }, [pendingAttach]);

  const retainAttachForInsertRetry = useCallback((retryFiles?: AttachFileRef[]) => {
    // Retain only failed files, including any completed copy destination.
    // Track the retained subset's ID so roots refetch does not immediately
    // re-apply it; the next Notes mount can retry insertion.
    if (pendingAttach) {
      const files = retryFiles ?? pendingAttach.files;
      const handoffId = [
        pendingAttach.noteRootId,
        pendingAttach.notePath,
        ...files.map((f) => f.path),
      ].join("\0");
      rearmHandoff({
        notePath: pendingAttach.notePath,
        noteRootId: pendingAttach.noteRootId,
        noteTitle: pendingAttach.noteTitle,
        files,
        copyIntoAttachments: pendingAttach.forceCopy,
      });
      retainedForRemountIdRef.current = handoffId;
      appliedHandoffIdRef.current = handoffId;
    }
    handoffRef.current = null;
    setPendingAttach(null);
  }, [pendingAttach]);

  return { pendingAttach, consumeAttach, retainAttachForLoadRetry, retainAttachForInsertRetry, error, dismissError };
}
