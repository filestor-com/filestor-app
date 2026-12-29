"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Columns2, Eye, FileCode } from "lucide-react";
import { contentUrl } from "@/lib/api";
import { useNotesStore, type NotesViewMode } from "@/lib/notes/store";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
import { ErrorBanner } from "@/components/ui/error-banner";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import {
  codeBlock,
  externalLink,
  footnote,
  internalLink,
  mathBlock,
  table,
  type Snippet,
} from "@/lib/notes/md-snippets";
import { buildWikiLinkInsert } from "@/lib/notes/path";
import { copyTextToClipboard } from "@/lib/notes/clipboard";
import { resolveAssetUrl } from "@/lib/notes/assets";
import type { AttachFileRef } from "@/lib/notes/attach";
import { resolveWikiLink } from "@/lib/notes/resolve";
import type { NoteGraph } from "@/lib/notes/graph";
import type { NoteIndexEntry, NoteTab } from "@/lib/notes/types";
import { noteCrumbs, noteSaveStatus } from "@/lib/notes/note-header";
import { findHeading, noteOutline, type HeadingJump } from "@/lib/notes/outline";
import { NoteEditor, type EditorActions } from "./note-editor";
import { useNoteAttachments } from "./use-note-attachments";
import { useNoteAutosave } from "./use-note-autosave";
import { NotePreview } from "./note-preview";
import { SharePublishDialog, type SharePublishTab } from "@/components/share/share-publish-dialog";
import { useShareEntry } from "@/components/share/use-share-entry";
import { AttachFromExplorerDialog } from "./attach-from-explorer-dialog";
import { useNotesContextMenu, type NotesMenuItem } from "./notes-context-menu";
import { NoteHeader } from "./note-header";

const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.8;
const SPLIT_KEYBOARD_STEP = 0.05;


export interface NoteViewProps {
  tab: NoteTab;
  graph: NoteGraph | null;
  canEdit: boolean;
  /** Full storage path of the current vault root (e.g. "s3://vault"); used to
   *  upload dropped/pasted attachments and resolve embedded asset URLs. */
  rootPath: string | null;
  viewMode: NotesViewMode;
  onChangeViewMode: (mode: NotesViewMode) => void;
  onOpenPath: (path: string) => void;
  onCreateMissing: (target: string) => void;
  onFollowTag: (tag: string) => void;
  onSaved: () => void;
  /** Rename the active note (bound to this tab by the workspace). */
  onRenameNote?: () => void;
  /** Delete the active note (bound to this tab by the workspace). */
  onDeleteNote?: () => void;
  /**
   * One-shot Explorer→Notes handoff: insert these files once the editor is
   * ready. Consumed by NoteView (cleared via onPendingAttachConsumed).
   */
  pendingAttach?: {
    files: AttachFileRef[];
    forceCopy?: boolean;
    /** True when the note tab was not already open — caret goes to end. */
    caretAtEnd?: boolean;
  } | null;
  onPendingAttachConsumed?: () => void;
  /** Destination note failed to load — re-arm the Explorer handoff. */
  onPendingAttachLoadFailed?: () => void;
  /** Re-arm failed files, including completed copies, so remount can retry. */
  onPendingAttachInsertFailed?: (retryFiles?: AttachFileRef[]) => void;
  /** The title's heading level: the page's `<h1>`, or an `<h2>` inside a
   *  view that has its own title (the Journal). */
  headingLevel?: 1 | 2;
  /** The vault's name, for the breadcrumb; null while unknown. */
  vaultName?: string | null;
  /** The note's entry in the vault index (tags, last edit); null while the
   *  index has none (loading, or the note left it). */
  entry?: NoteIndexEntry | null;
  /** Whether the user has a live published page of this note; null while
   *  unknown (`usePublishedNotes`). */
  published?: boolean | null;
  /** Whether the live workspace role is known: until it is, a note that
   *  cannot be written does not yet say "Read-only". */
  roleResolved?: boolean;
  /** The open-note access re-check found this note gone or no longer
   *  readable (403/404) while its tab stays open for unsaved edits: no
   *  Share or Publish, whatever the role or the user's own links. */
  accessLost?: boolean;
  /** The side panel's toggle, for the header; null where the page shows no
   *  side panel (the Journal). */
  sidePanel?: { open: boolean; onToggle: () => void } | null;
  /** A heading chosen in the side panel's Outline, to bring into view. */
  headingJump?: HeadingJump | null;
  /** The request was carried out (or cannot be): the page drops it, so a
   *  remounted note never carries it out again. */
  onHeadingJumpHandled?: (seq: number) => void;
}

const MODES: ReadonlyArray<SegmentedOption<NotesViewMode>> = [
  { value: "source", label: "Source", icon: <FileCode size={14} />, iconOnly: true },
  { value: "split", label: "Split", icon: <Columns2 size={14} />, iconOnly: true },
  { value: "reading", label: "Reading", icon: <Eye size={14} />, iconOnly: true },
];

export function NoteView({
  tab,
  graph,
  canEdit,
  rootPath,
  viewMode,
  onChangeViewMode,
  onOpenPath,
  onCreateMissing,
  onFollowTag,
  onSaved,
  onRenameNote,
  onDeleteNote,
  pendingAttach = null,
  onPendingAttachConsumed,
  onPendingAttachLoadFailed,
  onPendingAttachInsertFailed,
  headingLevel = 1,
  vaultName = null,
  entry = null,
  published = null,
  roleResolved = true,
  accessLost = false,
  sidePanel = null,
  headingJump = null,
  onHeadingJumpHandled,
}: NoteViewProps) {
  const { doc, isLoading, error, saveState, saveError, isDirty,
    handleDocChanged, handleSaveNow } = useNoteAutosave(tab.path, canEdit, onSaved);
  const [attachOpen, setAttachOpen] = useState(false);
  const noteSplitRatio = useNotesStore((s) => s.noteSplitRatio);
  const setNoteSplitRatio = useNotesStore((s) => s.setNoteSplitRatio);
  const editorActionsRef = useRef<EditorActions | null>(null);
  /** The Share & publish dialog's tab while it is open. */
  const [shareTab, setShareTab] = useState<SharePublishTab | null>(null);
  // Editors always; someone who can't write only where they have their own
  // active link (Share) or live page (Publish) to end (§ 5.3, § 5.6).
  // A note whose access was lost offers neither, and asks for nothing.
  const shareEntry = useShareEntry(accessLost ? null : tab.path, { note: true });
  const canShare = !accessLost && shareEntry.canShare;
  const canPublish = !accessLost && shareEntry.canPublish;
  /** Insert → External link…: the selected text the link will wrap, while
   *  its URL prompt is open. */
  const [linkPrompt, setLinkPrompt] = useState<{ text: string } | null>(null);
  const contextMenu = useNotesContextMenu();
  const contextMenuLabel = `Context menu for ${tab.title}`;
  const splitFrameRef = useRef<HTMLDivElement | null>(null);
  const crumbs = useMemo(
    () => (vaultName && rootPath ? noteCrumbs({ id: tab.rootId, name: vaultName, path: rootPath }, tab.path) : []),
    [vaultName, rootPath, tab.rootId, tab.path],
  );
  const saveStatus = noteSaveStatus({ canEdit, roleResolved, isDirty, saveState, saveError });

  const currentRelPath = useMemo(
    () => graph?.nodes.find((n) => n.path === tab.path)?.relPath ?? "",
    [graph, tab.path],
  );

  const handleFollowLink = useCallback(
    (hit: { target: string }) => {
      if (!graph) return;
      const res = resolveWikiLink(hit.target, currentRelPath, graph.maps);
      if (res.status === "resolved") onOpenPath(res.path);
      else onCreateMissing(hit.target);
    },
    [graph, currentRelPath, onOpenPath, onCreateMissing],
  );

  const getNotes = useCallback(
    () => graph?.nodes.map((n) => ({ title: n.title, relPath: n.relPath })) ?? [],
    [graph],
  );
  const getTags = useCallback(() => (graph ? [...graph.tags.keys()] : []), [graph]);

  const { noteDir, attachBanner, attachError, dismissAttachError, handleInsertFiles, runAttachInsert } = useNoteAttachments({
    tab, canEdit, rootPath, viewMode, onChangeViewMode, pendingAttach, onPendingAttachConsumed, onPendingAttachLoadFailed, onPendingAttachInsertFailed, editorActionsRef, doc, isLoading, error
  });

  const openAttachPicker = useCallback(() => {
    if (!canEdit) return;
    if (viewMode === "reading") return;
    setAttachOpen(true);
  }, [canEdit, viewMode]);

  // Mod-Shift-A opens the Attach picker (source/split only).
  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey) return;
      if (e.key.toLowerCase() !== "a") return;
      if (viewMode === "reading") return;
      const t = e.target;
      // Allow from editor / note chrome; skip when a modal input is focused elsewhere.
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) {
        // Still allow from search boxes inside our own attach dialog — but that
        // dialog isn't open yet when this shortcut fires.
        return;
      }
      e.preventDefault();
      setAttachOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEdit, viewMode]);

  // Resolve a Markdown asset src/href (e.g. "attachments/x.png") to the
  // authenticated content URL so embeds load in the preview. `inline=1` makes
  // the backend stream the bytes same-origin instead of 302-ing to a
  // cross-origin presigned URL, which keeps it within the page's strict
  // img-src CSP.
  const resolveSrc = useCallback(
    (src: string) => resolveAssetUrl(src, noteDir, (p) => contentUrl(p, { inline: true })),
    [noteDir],
  );

  // Robust clipboard write (execCommand-based) — works without the async
  // Clipboard API / in insecure contexts. See lib/notes/clipboard.
  const writeClipboard = (text: string) => {
    copyTextToClipboard(text);
  };

  const copyAsLink = useCallback(() => {
    const basename = tab.path.slice(tab.path.lastIndexOf("/") + 1);
    const target = currentRelPath || basename;
    writeClipboard(`[[${buildWikiLinkInsert(target, tab.title)}]]`);
  }, [currentRelPath, tab.path, tab.title]);

  // Built fresh on each right-click so editor selection state (hasSelection),
  // any preview text selection, and dirtiness reflect the moment of opening.
  const buildMenu = useCallback(
    (withEditorOps: boolean): NotesMenuItem[] => {
      const items: NotesMenuItem[] = [];
      const editor = editorActionsRef.current;
      if (withEditorOps && editor) {
        const hasSel = editor.hasSelection();
        if (canEdit) items.push({ label: "Cut", disabled: !hasSel, onClick: () => editor.cut() });
        items.push({ label: "Copy", disabled: !hasSel, onClick: () => editor.copy() });
        if (canEdit) items.push({ label: "Paste", onClick: () => void editor.paste() });
        items.push({ label: "Select all", onClick: () => editor.selectAll() });
        if (canEdit) {
          // Markdown formatting + block-insert, mirroring what you'd type by
          // hand. Inline snippets replace the selection; block snippets are
          // forced onto their own line (else `$$`/```` ``` ```` glued to text
          // wouldn't parse). Both honor the snippet's caret offset.
          const insert = (s: Snippet) => editor.replaceSelection(s.text, s.caret);
          const insertBlock = (s: Snippet) => editor.insertBlock(s.text, s.caret);
          items.push({
            label: "Format",
            children: [
              { label: "Bold", onClick: () => editor.surround("**") },
              { label: "Italic", onClick: () => editor.surround("*") },
              { label: "Strikethrough", onClick: () => editor.surround("~~") },
              { label: "Inline code", onClick: () => editor.surround("`") },
              { label: "Inline math", onClick: () => editor.surround("$") },
              { label: "sep-h", separator: true },
              { label: "Heading 1", onClick: () => editor.toggleLinePrefix("# ") },
              { label: "Heading 2", onClick: () => editor.toggleLinePrefix("## ") },
              { label: "Heading 3", onClick: () => editor.toggleLinePrefix("### ") },
              { label: "sep-l", separator: true },
              { label: "Quote", onClick: () => editor.toggleLinePrefix("> ") },
              { label: "Bullet list", onClick: () => editor.toggleLinePrefix("- ") },
              { label: "Numbered list", onClick: () => editor.toggleLinePrefix("1. ") },
              { label: "Task list", onClick: () => editor.toggleLinePrefix("- [ ] ") },
            ],
          });
          // "Link to note" lists the vault's other documents; picking one
          // inserts a [[wikilink]] (so it feeds the graph/backlinks). "Search
          // notes…" drops a blank [[ ]] that triggers the editor's
          // autocomplete — the path for large vaults / not-yet-listed notes.
          const DOC_LIMIT = 50;
          const docItems: NotesMenuItem[] = (graph?.nodes ?? [])
            .filter((n) => n.path !== tab.path)
            .slice()
            .sort((a, b) => a.title.localeCompare(b.title))
            .slice(0, DOC_LIMIT)
            .map((n) => ({
              label: n.title,
              onClick: () => editor.replaceSelection(`[[${buildWikiLinkInsert(n.relPath, n.title)}]]`),
            }));
          const linkChildren: NotesMenuItem[] = [
            { label: "Search notes… ([[)", onClick: () => insert(internalLink()) },
          ];
          if (docItems.length) linkChildren.push({ label: "sep-docs", separator: true }, ...docItems);

          items.push({
            label: "Insert",
            children: [
              { label: "Link to note", children: linkChildren },
              {
                label: "External link…",
                onClick: () => setLinkPrompt({ text: editor.getSelectionText() }),
              },
              {
                label: "Attach file from Explorer…",
                onClick: () => setAttachOpen(true),
              },
              { label: "sep-i", separator: true },
              { label: "Code block", onClick: () => insertBlock(codeBlock(editor.getSelectionText())) },
              { label: "Math block", onClick: () => insertBlock(mathBlock(editor.getSelectionText())) },
              { label: "Table", onClick: () => insertBlock(table()) },
              {
                label: "Footnote",
                onClick: () => {
                  // Use the next free [^n] so repeated footnotes don't collide.
                  const fn = footnote(doc ?? "");
                  insert(fn.ref);
                  editor.appendBlock(fn.definition);
                },
              },
            ],
          });
        }
        items.push({ label: "sep-ed", separator: true });
      } else if (!withEditorOps) {
        // Preview pane: we override the native menu, so re-offer Copy for any
        // selected rendered text (otherwise right-click-copy would be lost).
        const selected = typeof window !== "undefined" ? window.getSelection?.()?.toString() ?? "" : "";
        items.push({ label: "Copy", disabled: !selected, onClick: () => writeClipboard(selected) });
        items.push({ label: "sep-pv", separator: true });
      }
      if (canEdit) {
        items.push({
          label: "Save",
          disabled: !isDirty,
          onClick: () => doc != null && handleSaveNow(doc),
        });
      }
      items.push({ label: "Copy as link", onClick: copyAsLink });
      if (canPublish) {
        items.push({ label: "Publish to web…", onClick: () => setShareTab("publish") });
      }
      if (canEdit && (onRenameNote || onDeleteNote)) {
        items.push({ label: "sep-note", separator: true });
        if (onRenameNote) items.push({ label: "Rename note…", onClick: onRenameNote });
        if (onDeleteNote) items.push({ label: "Delete note", danger: true, onClick: onDeleteNote });
      }
      return items;
    },
    [canEdit, isDirty, doc, graph, tab.path, handleSaveNow, copyAsLink, onRenameNote, onDeleteNote, canPublish],
  );

  const showEditor = viewMode === "source" || viewMode === "split";
  const showPreview = viewMode === "reading" || viewMode === "split";
  const showSplit = showEditor && showPreview;

  // A heading chosen in the Outline: found again in the live text (which
  // may differ from the saved text the Outline read), it takes the editor's
  // cursor — the editor scrolls to it and takes focus — and scrolls the
  // preview to the very element rendered for it; in Reading the preview
  // takes focus. A request waits for the note's text and, where the editor
  // shows, for the editor mounted now (it loads on demand, again after
  // Reading unmounted it); once carried out — or found impossible — it is
  // handed back to the page, which drops it.
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const handledJumpRef = useRef<number | null>(null);
  useEffect(() => {
    if (!headingJump || headingJump.path !== tab.path || doc === null) return;
    if (handledJumpRef.current === headingJump.seq) return;
    if (showEditor && !editorReady) return;
    handledJumpRef.current = headingJump.seq;
    const live = noteOutline(doc);
    const found = findHeading(live, headingJump);
    if (found >= 0) {
      if (showPreview) {
        const heading = previewRef.current?.querySelectorAll("h1, h2, h3, h4, h5, h6")[live[found].index];
        heading?.scrollIntoView?.({ block: "start" });
        if (!showEditor) previewRef.current?.focus({ preventScroll: true });
      }
      if (showEditor) editorActionsRef.current?.setCursor(live[found].offset);
    }
    onHeadingJumpHandled?.(headingJump.seq);
  }, [headingJump, tab.path, doc, showEditor, showPreview, editorReady, onHeadingJumpHandled]);

  const startSplitResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const frame = splitFrameRef.current;
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      if (rect.width <= 0) return;
      event.preventDefault();
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (moveEvent: PointerEvent) => {
        setNoteSplitRatio((moveEvent.clientX - rect.left) / rect.width);
      };
      const onEnd = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    },
    [setNoteSplitRatio],
  );

  const editorPane = (
    <div
      className="h-full min-w-0 overflow-hidden"
      onContextMenu={(e) => contextMenu.onContextMenu(e, () => buildMenu(true), contextMenuLabel)}
      // Shift+F10 or the ContextMenu key in the editor (§ 6).
      onKeyDown={(e) => { contextMenu.onKeyDown(e, () => buildMenu(true), contextMenuLabel); }}
    >
      <NoteEditor
        key={tab.path}
        initialDoc={doc ?? ""}
        readOnly={!canEdit}
        onDocChanged={handleDocChanged}
        onSave={handleSaveNow}
        getNotes={getNotes}
        getTags={getTags}
        onFollowLink={handleFollowLink}
        onFollowTag={onFollowTag}
        onInsertFiles={handleInsertFiles}
        actionsRef={editorActionsRef}
        onReadyChange={setEditorReady}
      />
    </div>
  );

  const previewPane = (
    <div
      // Focusable, so the keyboard can scroll it and open its context menu
      // even when the rendered note holds no control (§ 6).
      ref={previewRef}
      role="region"
      aria-label={`${tab.title} preview`}
      tabIndex={0}
      className="h-full min-w-0 overflow-y-auto px-6 py-5 max-md:px-4 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
      onContextMenu={(e) => contextMenu.onContextMenu(e, () => buildMenu(false), contextMenuLabel)}
      onKeyDown={(e) => { contextMenu.onKeyDown(e, () => buildMenu(false), contextMenuLabel); }}
    >
      <NotePreview
        reading
        doc={doc ?? ""}
        graph={graph}
        currentRelPath={currentRelPath}
        resolveAssetUrl={resolveSrc}
        onOpenPath={onOpenPath}
        onCreateMissing={onCreateMissing}
        onFollowTag={onFollowTag}
      />
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <NoteHeader
        tab={tab}
        headingLevel={headingLevel}
        crumbs={crumbs}
        saveStatus={saveStatus}
        entry={entry}
        published={published}
        onFollowTag={onFollowTag}
        unsavedCopy={!canEdit && isDirty && doc !== null ? () => writeClipboard(doc) : null}
        attach={canEdit ? { disabled: viewMode === "reading", onAttach: openAttachPicker } : null}
        viewModeSwitch={
          <SegmentedControl<NotesViewMode>
            aria-label="View mode"
            value={viewMode}
            onChange={onChangeViewMode}
            options={MODES}
          />
        }
        onShare={canShare ? () => setShareTab("share") : null}
        onPublish={canPublish ? () => setShareTab("publish") : null}
        onCopyAsLink={copyAsLink}
        onRenameNote={canEdit ? onRenameNote : undefined}
        onDeleteNote={canEdit ? onDeleteNote : undefined}
        sidePanel={sidePanel}
      />

      {attachBanner && (
        <div className="border-b border-border bg-accent/10 px-3 py-1.5 text-xs text-text-primary">
          {attachBanner}
        </div>
      )}
      {attachError && (
        <div className="border-b border-border px-3 py-2">
          <ErrorBanner onDismiss={dismissAttachError}>{attachError}</ErrorBanner>
        </div>
      )}

      {error ? (
        <div className="p-4 text-sm text-danger">Couldn&apos;t load this note.</div>
      ) : isLoading || doc === null ? (
        <div className="p-4 text-sm text-text-muted">Loading…</div>
      ) : showSplit ? (
        <div
          ref={splitFrameRef}
          className="grid min-h-0 flex-1"
          style={{ gridTemplateColumns: `${noteSplitRatio}fr 5px ${1 - noteSplitRatio}fr` }}
        >
          {editorPane}
          <div
            role="separator"
            aria-label="Resize editor and preview"
            aria-orientation="vertical"
            aria-valuemin={SPLIT_MIN * 100}
            aria-valuemax={SPLIT_MAX * 100}
            aria-valuenow={Math.round(noteSplitRatio * 100)}
            tabIndex={0}
            onPointerDown={startSplitResize}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setNoteSplitRatio(noteSplitRatio - SPLIT_KEYBOARD_STEP);
              else if (e.key === "ArrowRight") setNoteSplitRatio(noteSplitRatio + SPLIT_KEYBOARD_STEP);
              else return;
              e.preventDefault();
            }}
            className="group relative z-10 cursor-col-resize border-x border-border-subtle focus:outline-none"
          >
            <div className="mx-auto h-full w-px bg-transparent group-hover:bg-accent group-focus:bg-accent" />
          </div>
          {previewPane}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {showEditor && <div className="min-w-0 flex-1 overflow-hidden">{editorPane}</div>}
          {showPreview && <div className="min-w-0 flex-1 overflow-hidden">{previewPane}</div>}
        </div>
      )}
      {contextMenu.menu}
      <PromptDialog
        open={linkPrompt !== null}
        title="Insert external link"
        label="Link URL"
        defaultValue="https://"
        submitLabel="Insert"
        inputType="url"
        requiredMessage="Enter a URL."
        onSubmit={(url) => {
          const text = linkPrompt?.text ?? "";
          setLinkPrompt(null);
          const editor = editorActionsRef.current;
          if (!editor) return;
          // CodeMirror keeps its selection while the dialog has focus, so
          // the link replaces exactly what was selected when it was asked.
          const snippet = externalLink(text, url);
          editor.replaceSelection(snippet.text, snippet.caret);
        }}
        onCancel={() => setLinkPrompt(null)}
        // The context menu that opened it is gone; the editor is the invoker.
        onAfterClose={() => editorActionsRef.current?.focus()}
      />
      <SharePublishDialog
        // Losing access to the note closes it (Appendix A, Identity).
        open={shareTab !== null && !accessLost}
        onClose={() => setShareTab(null)}
        path={tab.path}
        note
        initialTab={shareTab ?? "share"}
        // Opened from the context menu, which is gone, focus has nowhere to
        // return: the editor takes it. A header button gets it back itself.
        onAfterClose={() => {
          const active = document.activeElement;
          if (!active || active === document.body) editorActionsRef.current?.focus();
        }}
      />
      <AttachFromExplorerDialog
        open={attachOpen}
        onClose={() => setAttachOpen(false)}
        noteRootId={tab.rootId}
        noteRootPath={rootPath ?? ""}
        notePath={tab.path}
        onConfirm={async ({ files, forceCopy }) => {
          await runAttachInsert(files, { forceCopy });
        }}
      />
    </div>
  );
}
