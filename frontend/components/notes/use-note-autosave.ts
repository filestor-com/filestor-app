import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useFileActions, useNoteContent } from "@/lib/hooks";
import { ApiError } from "@/lib/api-error";
import { useNotesStore } from "@/lib/notes/store";
import { createDebouncedSaver, type DebouncedSaver } from "@/lib/notes/editor-util";
import { noteSaverScope, type NoteDraft } from "@/lib/notes/saver-registry";
import { identityEpoch, isCurrentIdentityEpoch } from "@/lib/identity-epoch";

const SAVE_DELAY_MS = 800;
type SaveState = "idle" | "saving" | "saved" | "error";

/** Persistence lifecycle for one path-keyed editor. */
export function useNoteAutosave(path: string, canEdit: boolean, onSaved: () => void) {
  // The saver scope of the identity this editor mounted under: its drafts and
  // writes live there, and a replaced identity's scope admits no write.
  const [registry] = useState(noteSaverScope);
  const { data: initialContent, isLoading, error } = useNoteContent(path);
  const [doc, setDoc] = useState<string | null>(() => registry.getDraft(path)?.text ?? null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const setDirty = useNotesStore((s) => s.setDirty);
  const isDirty = useNotesStore((s) => s.dirtyPaths.includes(path));
  const queryClient = useQueryClient();
  const fileActions = useFileActions();
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const saverRef = useRef<DebouncedSaver | null>(null);
  const scheduledDraftRef = useRef<NoteDraft | undefined>(undefined);
  // The identity this editor belongs to: its writes never run, and their
  // results never land, once another user or workspace has signed in.
  const epochRef = useRef(identityEpoch());
  // Read when a write fires, not when it was scheduled: after a downgrade a
  // pending save fails as read-only and its draft stays (Appendix A,
  // Identity), instead of being sent or counted as saved.
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;

  useEffect(() => {
    if (registry.getDraft(path)) setDirty(path, true);
  }, [path, setDirty]);
  // Promise of the most recent fired save (resolves true/false), so a pre-move
  // flush can AWAIT the write — and learn whether it succeeded — before the
  // path moves.
  const inFlightRef = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    const current = registry.getDraft(path)?.text ?? initialContent;
    if (current !== undefined) setDoc(current);
  }, [initialContent, path]);

  const save = useCallback(
    (text: string, draft: NoteDraft | undefined): Promise<boolean> => {
      const epoch = epochRef.current;
      return registry.enqueue(path, async () => {
        if (!canEditRef.current) {
          setSaveState("error");
          setSaveError("Read-only");
          return false;
        }
        setSaveState("saving");
        setSaveError(null);
        try {
          await fileActions.updateText(path, text);
          if (!isCurrentIdentityEpoch(epoch)) return false;
          // Keep the content query in sync with what we just persisted.
          // useNoteContent uses staleTime:Infinity + a 5-min gcTime, so without
          // this a closed-then-reopened tab would re-serve the pre-edit text
          // (and a subsequent keystroke could overwrite disk with stale text).
          queryClient.setQueryData(["note-content", path], text);
          if (registry.acknowledgeDraft(path, draft)) {
            setDirty(path, false);
            setSaveState("saved");
          }
          onSavedRef.current();
          return true;
        } catch (e) {
          setSaveState("error");
          setSaveError(e instanceof ApiError ? e.message : "Save failed");
          return false;
        }
      });
    },
    [path, setDirty, queryClient, fileActions],
  );

  // One saver per mounted note (the parent keys the editor by path). Flush on
  // unmount so switching tabs / closing never drops a pending edit. The save
  // callback stashes its promise so a pre-move flush can await it.
  useEffect(() => {
    const saver = createDebouncedSaver((text) => {
      const result = save(text, scheduledDraftRef.current);
      inFlightRef.current = result;
      // Track at module level too, so a move can await this write even after
      // this editor unmounts (e.g. switch-tab-then-move-from-sidebar).
      registry.track(path, result);
    }, SAVE_DELAY_MS);
    saverRef.current = saver;
    return () => {
      saver.flush();
      saverRef.current = null;
    };
  }, [save, path]);

  // Expose path-keyed flush/cancel so a move can (a) persist this note's
  // pending edit before the server moves its bytes — otherwise the unmount
  // flush above would write stale text back to the pre-move path — and (b)
  // drop an edit typed DURING the move so it isn't written back afterward.
  // Re-registers whenever the tab's path changes.
  useEffect(() => {
    return registry.register(path, {
      flush: async (): Promise<boolean> => {
        saverRef.current?.flush();
        return inFlightRef.current ? inFlightRef.current : true;
      },
      cancel: () => saverRef.current?.cancel(),
    });
  }, [path]);

  // Flush on blur / page unload too.
  useEffect(() => {
    const flush = () => saverRef.current?.flush();
    window.addEventListener("blur", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("blur", flush);
      window.removeEventListener("beforeunload", flush);
    };
  }, []);

  const handleDocChanged = useCallback(
    (text: string) => {
      setDoc(text);
      if (!canEdit) return;
      scheduledDraftRef.current = registry.rememberDraft(path, text);
      setDirty(path, true);
      setSaveState("idle");
      saverRef.current?.schedule(text);
    },
    [canEdit, path, setDirty],
  );

  const handleSaveNow = useCallback(
    (text: string) => {
      if (!canEdit) return;
      scheduledDraftRef.current = registry.rememberDraft(path, text);
      setDoc(text);
      setDirty(path, true);
      saverRef.current?.schedule(text);
      saverRef.current?.flush();
    },
    [canEdit, path, setDirty],
  );

  return { doc, isLoading, error, saveState, saveError, isDirty,
    handleDocChanged, handleSaveNow };
}
