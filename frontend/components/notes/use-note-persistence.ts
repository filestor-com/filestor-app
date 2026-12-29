"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useFileActions } from "@/lib/hooks";
import { createDebouncedSaver, type DebouncedSaver } from "@/lib/notes/editor-util";
import { noteSaverScope, type NoteDraft } from "@/lib/notes/saver-registry";
import { useNotesStore } from "@/lib/notes/store";
import { identityEpoch, isCurrentIdentityEpoch } from "@/lib/identity-epoch";
import { ApiError } from "@/lib/api-error";
import type { NoteSaveState } from "@/lib/notes/note-header";

/** Shared persistence lifecycle for typed-note editors: update the file and
 * query cache, track dirtiness, and register a flushable debounced saver for
 * move/rename operations. Its save state is the note header's (§ 5.3,
 * § 5.4): "saving" while a write is out, "saved" once the latest edit has
 * landed, "error" with the reason when a write fails, and "idle" otherwise
 * (an edit not yet sent says nothing). Loading is the caller's
 * (`useNoteDocument`), so a failed read never reads as a failed save. */
export function useNotePersistence({
  path,
  canEdit,
  onChanged,
  saveDelayMs,
}: {
  path: string;
  canEdit: boolean;
  onChanged: () => void;
  saveDelayMs: number;
}) {
  const [saveState, setSaveState] = useState<NoteSaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  // The saver scope of the identity this editor mounted under.
  const [registry] = useState(noteSaverScope);
  const queryClient = useQueryClient();
  const fileActions = useFileActions();
  const setDirty = useNotesStore((state) => state.setDirty);
  const onChangedRef = useRef(onChanged);
  const saverRef = useRef<DebouncedSaver | null>(null);
  const scheduledDraftRef = useRef<NoteDraft | undefined>(undefined);

  useEffect(() => {
    if (registry.getDraft(path)) setDirty(path, true);
  }, [path, setDirty]);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  onChangedRef.current = onChanged;
  // As in useNoteAutosave: writes belong to the identity the editor mounted
  // under, and a downgrade makes a pending save fail as read-only.
  const epochRef = useRef(identityEpoch());
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;

  const save = useCallback((serialized: string, draft: NoteDraft | undefined): Promise<boolean> => {
    const epoch = epochRef.current;
    return registry.enqueue(path, async () => {
      if (!canEditRef.current) {
        // Refused as read-only; the view offers the retained draft instead.
        setSaveState("idle");
        return false;
      }
      setSaveState("saving");
      setSaveError(null);
      try {
        await fileActions.updateText(path, serialized);
        if (!isCurrentIdentityEpoch(epoch)) return false;
        queryClient.setQueryData(["note-content", path], serialized);
        // A newer edit than this write waits for its own; until it is sent
        // nothing is claimed.
        if (registry.acknowledgeDraft(path, draft)) {
          setDirty(path, false);
          setSaveState("saved");
        } else {
          setSaveState("idle");
        }
        onChangedRef.current();
        return true;
      } catch (e) {
        // Only the latest revision's failure describes the document; one a
        // newer edit superseded says nothing, as that edit has not been sent.
        if (registry.getDraft(path) === draft) {
          setSaveState("error");
          setSaveError(e instanceof ApiError ? e.message : "Save failed");
        } else {
          setSaveState("idle");
        }
        return false;
      }
    });
  }, [path, queryClient, setDirty, fileActions]);

  useEffect(() => {
    const saver = createDebouncedSaver((serialized) => {
      const result = save(serialized, scheduledDraftRef.current);
      inFlightRef.current = result;
      registry.track(path, result);
    }, saveDelayMs);
    saverRef.current = saver;
    const unregister = registry.register(path, {
      flush: async (): Promise<boolean> => {
        saverRef.current?.flush();
        return inFlightRef.current ?? true;
      },
      cancel: () => saverRef.current?.cancel(),
    });
    return () => {
      unregister();
      saver.flush();
    };
  }, [path, save, saveDelayMs]);

  // An edit not yet sent says nothing (§ 5.3): "Saved" or an earlier
  // failure no longer describes the document, even mid-stroke.
  const markDirty = useCallback(() => {
    if (!canEdit) return;
    registry.rememberDraft(path);
    setDirty(path, true);
    setSaveState("idle");
    setSaveError(null);
  }, [canEdit, path, setDirty]);
  const scheduleSave = useCallback(
    (serialized: string) => {
      if (!canEdit) return;
      scheduledDraftRef.current = registry.rememberDraft(path, serialized);
      setSaveState("idle");
      setSaveError(null);
      saverRef.current?.schedule(serialized);
    },
    [canEdit, path],
  );

  const loadText = useCallback(async () => {
    const pending = registry.getDraft(path)?.text;
    if (pending !== undefined) return pending;
    const response = await fileActions.content(path, { inline: true });
    const text = await response.text();
    return registry.getDraft(path)?.text ?? text;
  }, [fileActions, path]);

  // A dirty document the editor may no longer save (a role downgrade): the
  // view keeps it open read-only and offers it for copying or download.
  const dirty = useNotesStore((state) => state.dirtyPaths.includes(path));
  const readOnlyUnsaved = !canEdit && dirty;

  return {
    saveState,
    saveError,
    isDirty: dirty,
    readOnlyUnsaved,
    markDirty,
    scheduleSave,
    loadText,
  };
}
