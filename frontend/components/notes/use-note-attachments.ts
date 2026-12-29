"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ApiError } from "@/lib/api-error";
import { useFileActions, useNotesActions } from "@/lib/hooks";
import { assetMarkdown, isImageFile, isPdfFile } from "@/lib/notes/assets";
import { AttachInsertError } from "@/lib/notes/insert-attach";
import { joinNoteChild, noteDirectoryForPath, type AttachFileRef } from "@/lib/notes/attach";
import { useErrorNotice } from "@/lib/use-decision-request";
import { IdentityChangedError, identityEpoch, isCurrentIdentityEpoch } from "@/lib/identity-epoch";
import { isWorkspaceDraining } from "@/lib/workspace-drain";
import type { NoteViewProps } from "./note-view";
import type { EditorActions } from "./note-editor";

/** Failed uploads named in full before the rest are only counted. */
const LISTED_FAILURES = 3;

/** One message for every file of a drop or paste that failed to upload. */
function uploadFailureMessage(failures: Array<{ name: string; reason: string }>): string {
  if (failures.length === 1) return `Couldn’t upload ${failures[0].name}: ${failures[0].reason}`;
  const listed = failures.slice(0, LISTED_FAILURES).map((f) => `${f.name} (${f.reason})`).join("; ");
  const more = failures.length - LISTED_FAILURES;
  return `Couldn’t upload ${failures.length} files: ${listed}${more > 0 ? ` and ${more} more` : ""}.`;
}

type AttachmentOptions = Pick<NoteViewProps,
  "tab" | "canEdit" | "rootPath" | "viewMode" | "onChangeViewMode" | "pendingAttach" |
  "onPendingAttachConsumed" | "onPendingAttachLoadFailed" | "onPendingAttachInsertFailed"
> & {
  editorActionsRef: RefObject<EditorActions | null>;
  doc: string | null;
  isLoading: boolean;
  error: unknown;
};

export function useNoteAttachments({ tab, canEdit, rootPath, viewMode, onChangeViewMode, pendingAttach, onPendingAttachConsumed, onPendingAttachLoadFailed, onPendingAttachInsertFailed, editorActionsRef, doc, isLoading, error }: AttachmentOptions) {
  const fileActions = useFileActions();
  const notesActions = useNotesActions();
  // Every insert gets a full interval, even when its text matches the last one.
  const [confirmation, setConfirmation] = useState<{ message: string } | null>(null);
  useEffect(() => {
    if (!confirmation) return;
    const timer = window.setTimeout(() => setConfirmation(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmation]);
  /** Why an upload or attach failed, for the View's `ErrorBanner`. */
  const { error: attachError, setError: setAttachError, dismissError: dismissAttachError } = useErrorNotice();
  // The note's own storage folder, e.g. "s3://vault/Projects" for
  // "s3://vault/Projects/Alpha.md". Attachments go in <noteDir>/attachments
  // and relative asset paths resolve against it (Obsidian "subfolder under
  // current folder" behavior). Falls back to the vault root — preserving a
  // trailing slash on roots like `agent://id/`.
  const noteDir = useMemo(
    () => noteDirectoryForPath(tab.path, rootPath),
    [tab.path, rootPath],
  );

  // Upload dropped/pasted files into <noteDir>/attachments and insert a
  // Markdown embed (image/PDF) or link (other) at the drop point. The inserted
  // path is relative to the note's folder.
  const handleInsertFiles = useCallback(
    async (files: File[], pos: number) => {
      const editor = editorActionsRef.current;
      if (!canEdit || !noteDir || !editor) return;
      editor.setCursor(pos);
      const dir = joinNoteChild(noteDir, "attachments");
      const prefix = noteDir.endsWith("/") ? noteDir : `${noteDir}/`;
      setAttachError(null);
      // The identity these uploads belong to: once another user or workspace
      // signs in, no further file is uploaded and nothing is inserted.
      const epoch = identityEpoch();
      // Collected, then reported once, so no failure overwrites another.
      const failures: Array<{ name: string; reason: string }> = [];
      for (const [index, file] of files.entries()) {
        if (!isCurrentIdentityEpoch(epoch)) return;
        // A workspace switch stops the batch between files (§ 4.2); the
        // ones not sent are reported, in case the switch does not happen.
        if (isWorkspaceDraining()) {
          for (const rest of files.slice(index)) failures.push({ name: rest.name, reason: "not uploaded, the workspace is switching" });
          break;
        }
        try {
          const entry: { path: string } = await fileActions.upload(dir, file);
          if (!isCurrentIdentityEpoch(epoch)) return;
          const rel = entry.path.startsWith(prefix)
            ? entry.path.slice(prefix.length)
            : entry.path;
          // Images and PDFs embed inline (![]); other files become links.
          const embed = isImageFile(file) || isPdfFile(file);
          editor.replaceSelection(`${assetMarkdown(file.name, rel, embed)}\n`);
        } catch (e) {
          failures.push({ name: file.name, reason: e instanceof ApiError ? e.message : "Upload failed" });
        }
      }
      if (failures.length > 0) setAttachError(uploadFailureMessage(failures));
    },
    [canEdit, noteDir, fileActions, editorActionsRef, setAttachError],
  );

  const runAttachInsert = useCallback(
    async (
      files: AttachFileRef[],
      opts: { forceCopy?: boolean; caretAtEnd?: boolean } = {},
    ) => {
      const editor = editorActionsRef.current;
      if (!canEdit) {
        // Thrown like the other refusals, so the caller shows it where the
        // attach was asked for (the picker, or the handoff's banner).
        throw new Error("Read-only");
      }
      if (!noteDir || !rootPath) {
        throw new Error("Note vault path isn’t ready yet. Try again in a moment.");
      }
      if (!editor) {
        // Keep the Attach picker open — a silent return looks like success.
        throw new Error("Editor isn’t ready yet. Switch to Source or Split, then try Attach again.");
      }
      const result = await notesActions.insertExplorerFilesIntoNote({
        editor,
        notePath: tab.path,
        noteDir,
        noteRootPath: rootPath,
        files,
        forceCopy: opts.forceCopy,
        caretAtEnd: opts.caretAtEnd,
        docLength: (doc ?? "").length,
      });
      if (result.failed.length) {
        throw new AttachInsertError(
          `Couldn’t attach: ${result.failed.map((f) => `${f.name} (${f.error})`).join("; ")}`,
          result.retryFiles,
        );
      }
      if (result.inserted.length === 0) {
        // A sole self-skip must not look like a successful attachment.
        throw new Error(
          "Nothing was attached. The selection may already be this note.",
        );
      }
      const names = result.inserted.join(", ");
      setAttachError(null);
      setConfirmation({ message: `Attached ${names} to ${tab.title}` });
    },
    [canEdit, noteDir, rootPath, tab.path, tab.title, doc, notesActions, setAttachError],
  );

  // Explorer → Notes sessionStorage handoff: insert once the editor + doc are ready.
  // Reading mode unmounts the editor, so flip to source first (persisted viewMode).
  const loadFailNotifiedRef = useRef(false);
  /** Blocks effect restarts from starting a second insert while one is in flight
   *  (doc updates from replaceSelection, view-mode flips, parent re-renders). */
  const insertInFlightRef = useRef(false);
  useEffect(() => {
    if (!pendingAttach) {
      loadFailNotifiedRef.current = false;
      insertInFlightRef.current = false;
      return;
    }
    if (!canEdit) return;
    // Load failed: re-arm sessionStorage (navigate-away) but keep pendingAttach
    // so a later successful load in this session can still insert.
    if (error && !isLoading) {
      if (!loadFailNotifiedRef.current) {
        loadFailNotifiedRef.current = true;
        setAttachError(
          "Couldn’t load this note, so attach was deferred. It will retry when the note opens successfully.",
        );
        onPendingAttachLoadFailed?.();
      }
      return;
    }
    if (doc === null || isLoading) return;
    loadFailNotifiedRef.current = false;
    if (viewMode === "reading") {
      onChangeViewMode("source");
      return;
    }
    // Already claimed this handoff — do not start another copy/insert.
    if (insertInFlightRef.current) return;

    let cancelled = false;
    let tries = 0;

    const attempt = () => {
      if (cancelled || insertInFlightRef.current) return;
      const editor = editorActionsRef.current;
      if (!editor) {
        if (tries++ < 40) {
          window.setTimeout(attempt, 50);
        } else {
          setAttachError(
            "Couldn’t attach: editor wasn’t ready. Attach was saved — switch to Source or Split and open Notes again to retry.",
          );
          // Do not consume — re-arm so a remount can retry once the editor exists.
          onPendingAttachInsertFailed?.();
        }
        return;
      }
      const payload = pendingAttach;
      // Claim before the async insert so effect restarts cannot double-fire.
      insertInFlightRef.current = true;
      // Consume only after a successful insert. Early clear dropped the only
      // Explorer→Notes bridge when copy/upload/editor insert failed.
      void runAttachInsert(payload.files, {
        forceCopy: payload.forceCopy,
        caretAtEnd: payload.caretAtEnd,
      })
        .then(() => {
          // Always consume on success — even if this effect cleaned up mid-flight
          // the bytes/markdown already landed and must not retry.
          onPendingAttachConsumed?.();
        })
        .catch((e) => {
          insertInFlightRef.current = false;
          // The identity went away mid-insert: nothing to report or re-arm.
          if (e instanceof IdentityChangedError) return;
          setAttachError(e instanceof Error ? e.message : "Couldn’t attach files");
          onPendingAttachInsertFailed?.(e instanceof AttachInsertError ? e.retryFiles : undefined);
        });
    };

    attempt();
    return () => {
      cancelled = true;
    };
  }, [
    pendingAttach,
    canEdit,
    doc,
    isLoading,
    error,
    viewMode,
    onChangeViewMode,
    onPendingAttachConsumed,
    onPendingAttachLoadFailed,
    onPendingAttachInsertFailed,
    runAttachInsert,
    setAttachError,
  ]);

  return { noteDir, attachBanner: confirmation?.message ?? null, attachError, dismissAttachError, handleInsertFiles, runAttachInsert };
}
