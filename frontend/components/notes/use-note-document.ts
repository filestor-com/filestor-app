"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useNotePersistence } from "./use-note-persistence";

export type NoteLoadState = "loading" | "ready" | "error";

/**
 * One typed note's document — a board, drawing or event calendar
 * (docs/design/ui-refresh.md § 5.4): its load, the document as edited, and
 * its debounced save through `useNotePersistence`. The view keys its editor
 * by path; a change of path still blanks the document first and drops the
 * earlier read, so a late result never lands on the next note, and edits
 * made while nothing is loaded (or after a failed load) are never saved
 * against it.
 *
 * `update` applies an edit locally and, unless `save` is false (a drawing's
 * stroke still in progress), schedules its save. A view that may not edit
 * changes nothing: its document stays as loaded, or as the draft it can no
 * longer save, which `unsavedText` offers for copying or download.
 */
export function useNoteDocument<T>({
  path,
  canEdit,
  onChanged,
  saveDelayMs,
  parse,
  serialize,
}: {
  path: string;
  canEdit: boolean;
  onChanged: () => void;
  saveDelayMs: number;
  /** The note's text as the editor's document. */
  parse: (text: string) => T;
  /** The document as the note's text, as saved. */
  serialize: (doc: T) => string;
}) {
  const { saveState, saveError, isDirty, readOnlyUnsaved, markDirty, scheduleSave, loadText } = useNotePersistence({
    path,
    canEdit,
    onChanged,
    saveDelayMs,
  });
  const [doc, setDoc] = useState<T | null>(null);
  const [loadState, setLoadState] = useState<NoteLoadState>("loading");
  // The latest document, so an edit computes from it and schedules its save
  // outside a state updater (updaters must stay pure).
  const docRef = useRef<T | null>(null);
  const parseRef = useRef(parse);
  parseRef.current = parse;
  const serializeRef = useRef(serialize);
  serializeRef.current = serialize;

  useEffect(() => {
    docRef.current = null;
    setDoc(null);
    setLoadState("loading");
    let cancelled = false;
    void loadText()
      .then((text) => {
        if (cancelled) return;
        const next = parseRef.current(text);
        docRef.current = next;
        setDoc(next);
        setLoadState("ready");
      })
      .catch(() => {
        if (!cancelled) setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
    // The read belongs to the path; `loadText` follows it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const getDoc = useCallback(() => docRef.current, []);

  const update = useCallback(
    (next: T, { save = true }: { save?: boolean } = {}) => {
      if (!canEdit || docRef.current === null) return;
      docRef.current = next;
      setDoc(next);
      markDirty();
      if (save) scheduleSave(serializeRef.current(next));
    },
    [canEdit, markDirty, scheduleSave],
  );

  /** The document as it would have been saved, while it is unsaved and may
   *  no longer be saved (a downgrade, or access lost while open). */
  const unsavedText = readOnlyUnsaved && doc !== null ? serialize(doc) : null;

  return { doc, getDoc, loadState, update, saveState, saveError, isDirty, unsavedText };
}
