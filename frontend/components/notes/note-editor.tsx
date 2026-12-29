"use client";

import { useEffect, useRef, type MutableRefObject } from "react";
import type { NotesEditorHandle } from "@/lib/notes/editor";

/** Imperative editor commands surfaced to the note view's context menu. */
export type EditorActions = Pick<
  NotesEditorHandle,
  | "hasSelection"
  | "copy"
  | "cut"
  | "paste"
  | "selectAll"
  | "focus"
  | "getSelectionText"
  | "surround"
  | "toggleLinePrefix"
  | "replaceSelection"
  | "insertBlock"
  | "appendBlock"
  | "setCursor"
>;

export interface NoteEditorProps {
  /** Initial document — the editor is uncontrolled after mount. Parent
   *  remounts this component (key={path}) to load a different note. */
  initialDoc: string;
  readOnly: boolean;
  onDocChanged: (doc: string) => void;
  /** Mod-S / explicit save. */
  onSave: (doc: string) => void;
  getNotes: () => Array<{ title: string; relPath: string }>;
  getTags: () => string[];
  onFollowLink: (hit: { target: string; heading: string | null; alias: string | null }) => void;
  onFollowTag: (tag: string) => void;
  /** Files dropped/pasted into the editor + the document offset to insert at. */
  onInsertFiles?: (files: File[], pos: number) => void;
  /** Populated with imperative editor commands while mounted; nulled on
   *  unmount. Lets the note-view context menu drive cut/copy/paste/etc. */
  actionsRef?: MutableRefObject<EditorActions | null>;
  /** `true` once this editor (loaded on demand) is up and `actionsRef` set,
   *  `false` when it goes: readiness belongs to the editor mounted now. */
  onReadyChange?: (ready: boolean) => void;
}

export function NoteEditor(props: NoteEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<NotesEditorHandle | null>(null);
  // Keep the latest callbacks/providers without re-creating the editor.
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    let cancelled = false;
    // Dynamic import keeps CodeMirror out of SSR and the initial bundle.
    void import("@/lib/notes/editor").then(({ createNotesEditor }) => {
      if (cancelled || !containerRef.current) return;
      const handle = createNotesEditor({
        parent: containerRef.current,
        doc: propsRef.current.initialDoc,
        readOnly: propsRef.current.readOnly,
        onDocChanged: (d) => propsRef.current.onDocChanged(d),
        onSave: (d) => propsRef.current.onSave(d),
        completions: {
          notes: () => propsRef.current.getNotes(),
          tags: () => propsRef.current.getTags(),
        },
        onFollowLink: (hit) => propsRef.current.onFollowLink(hit),
        onFollowTag: (tag) => propsRef.current.onFollowTag(tag),
        onInsertFiles: (files, pos) => propsRef.current.onInsertFiles?.(files, pos),
      });
      handleRef.current = handle;
      if (propsRef.current.actionsRef) {
        propsRef.current.actionsRef.current = {
          hasSelection: () => handle.hasSelection(),
          copy: () => handle.copy(),
          cut: () => handle.cut(),
          paste: () => handle.paste(),
          selectAll: () => handle.selectAll(),
          focus: () => handle.focus(),
          getSelectionText: () => handle.getSelectionText(),
          surround: (b, a) => handle.surround(b, a),
          toggleLinePrefix: (p) => handle.toggleLinePrefix(p),
          replaceSelection: (t, c) => handle.replaceSelection(t, c),
          insertBlock: (t, c) => handle.insertBlock(t, c),
          appendBlock: (t) => handle.appendBlock(t),
          setCursor: (p) => handle.setCursor(p),
        };
      }
      propsRef.current.onReadyChange?.(true);
    });
    return () => {
      cancelled = true;
      if (propsRef.current.actionsRef) propsRef.current.actionsRef.current = null;
      propsRef.current.onReadyChange?.(false);
      handleRef.current?.destroy();
      handleRef.current = null;
    };
    // Mount once per note; parent keys this component by path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    handleRef.current?.setReadOnly(props.readOnly);
  }, [props.readOnly]);

  return <div ref={containerRef} className="h-full overflow-hidden" />;
}
