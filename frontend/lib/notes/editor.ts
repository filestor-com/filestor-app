// CodeMirror 6 factory for the notes editor. Imported dynamically (never at
// module top in a component) so the editor bundle stays out of SSR.
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, drawSelection, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, selectAll } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";
import { linkAtOffset, matchTagTrigger, matchWikiTrigger, tagAtOffset } from "./editor-util";
import { buildWikiLinkInsert } from "./path";

export interface NoteCompletionData {
  notes: () => Array<{ title: string; relPath: string }>;
  tags: () => string[];
}

export interface NotesEditorOptions {
  parent: HTMLElement;
  doc: string;
  readOnly: boolean;
  onDocChanged: (doc: string) => void;
  onSave: (doc: string) => void;
  completions: NoteCompletionData;
  /** Cmd/Ctrl-click on a [[wikilink]]. */
  onFollowLink: (hit: { target: string; heading: string | null; alias: string | null }) => void;
  /** Cmd/Ctrl-click on a #tag. */
  onFollowTag: (tag: string) => void;
  /** Files dropped or pasted into the editor, with the document offset to
   *  insert at (drop point, or the caret for paste). */
  onInsertFiles?: (files: File[], pos: number) => void;
}

export interface NotesEditorHandle {
  view: EditorView;
  setReadOnly: (readOnly: boolean) => void;
  getDoc: () => string;
  setDoc: (doc: string) => void;
  /** True if the primary selection covers any text. */
  hasSelection: () => boolean;
  /** Copy the selection to the clipboard (no-op when empty). */
  copy: () => void;
  /** Cut the selection to the clipboard and remove it from the doc. */
  cut: () => void;
  /** Insert clipboard text at the selection. */
  paste: () => Promise<void>;
  selectAll: () => void;
  focus: () => void;
  /** Text of the primary selection (empty string when collapsed). */
  getSelectionText: () => string;
  /** Wrap the selection with `before`/`after` (defaults `after` to `before`);
   *  with no selection, inserts the markers and places the caret between them. */
  surround: (before: string, after?: string) => void;
  /** Toggle a line prefix (e.g. "# ", "> ", "- ") on every selected line. */
  toggleLinePrefix: (prefix: string) => void;
  /** Replace the selection with `text`; caret goes to `from + caretOffset`
   *  (defaults to the end of the inserted text). */
  replaceSelection: (text: string, caretOffset?: number) => void;
  /** Insert `text` as a block: forced onto its own line (a leading newline is
   *  added when the caret isn't at line start, and a trailing newline when the
   *  next char isn't already one) so fenced code / math / tables parse. Caret
   *  goes to the inserted block's start + `caretOffset`. */
  insertBlock: (text: string, caretOffset?: number) => void;
  /** Append `text` as its own block at the end of the document. */
  appendBlock: (text: string) => void;
  /** Move the caret to a document offset (clamped) and focus the editor. */
  setCursor: (pos: number) => void;
  destroy: () => void;
}

const highlightStyle = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.5em", fontWeight: "700" },
  { tag: t.heading2, fontSize: "1.3em", fontWeight: "700" },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--accent)", textDecoration: "underline" },
  { tag: [t.monospace], fontFamily: "var(--font-mono, monospace)", color: "var(--accent)" },
  { tag: t.quote, color: "var(--text-secondary)", fontStyle: "italic" },
  { tag: t.list, color: "var(--text-secondary)" },
]);

const editorTheme = EditorView.theme({
  "&": { height: "100%", color: "var(--text-primary)", backgroundColor: "transparent", fontSize: "0.95rem" },
  ".cm-content": { fontFamily: "var(--font-mono, ui-monospace, monospace)", padding: "1rem 0", caretColor: "var(--text-primary)" },
  ".cm-scroller": { lineHeight: "1.7", overflow: "auto" },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor": { borderLeftColor: "var(--text-primary)" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--bg-hover) 50%, transparent)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "color-mix(in srgb, var(--accent) 25%, transparent)" },
  ".cm-tooltip": { backgroundColor: "var(--bg-titlebar)", border: "1px solid var(--border)", borderRadius: "var(--radius-button, 6px)" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--accent)", color: "#fff" },
});

function endsWithClose(view: EditorView, pos: number): boolean {
  return view.state.sliceDoc(pos, pos + 2) === "]]";
}

function makeCompletionSource(data: NoteCompletionData) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const textBefore = context.state.sliceDoc(line.from, context.pos);

    const wiki = matchWikiTrigger(textBefore);
    if (wiki) {
      const from = line.from + wiki.from;
      const q = wiki.query.toLowerCase();
      const options: Completion[] = data
        .notes()
        .filter((n) => n.title.toLowerCase().includes(q) || n.relPath.toLowerCase().includes(q))
        .slice(0, 50)
        .map((n) => ({
          label: n.title,
          detail: n.relPath,
          type: "text",
          apply: (view, _c, aFrom, aTo) => {
            // Insert the resolvable rel-path (extensionless) with a `|title`
            // alias for display — see buildWikiLinkInsert. The bare title
            // could be unresolvable (frontmatter title / duplicate basename).
            const link = buildWikiLinkInsert(n.relPath, n.title);
            const insert = endsWithClose(view, aTo) ? link : `${link}]]`;
            view.dispatch({ changes: { from: aFrom, to: aTo, insert }, selection: { anchor: aFrom + insert.length } });
          },
        }));
      return { from, options, validFor: /[^[\]\n]*/ };
    }

    const tag = matchTagTrigger(textBefore);
    if (tag) {
      const from = line.from + tag.from;
      const q = tag.query.toLowerCase();
      const options: Completion[] = data
        .tags()
        .filter((tg) => tg.toLowerCase().includes(q))
        .slice(0, 50)
        .map((tg) => ({ label: tg, type: "keyword" }));
      if (options.length === 0) return null;
      return { from, options, validFor: /[\w/-]*/ };
    }
    return null;
  };
}

export function createNotesEditor(options: NotesEditorOptions): NotesEditorHandle {
  const readOnlyComp = new Compartment();

  const clickHandlers = EditorView.domEventHandlers({
    mousedown: (event, view) => {
      if (!(event.metaKey || event.ctrlKey)) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return false;
      const line = view.state.doc.lineAt(pos);
      const offset = pos - line.from;
      const link = linkAtOffset(line.text, offset);
      if (link) {
        event.preventDefault();
        options.onFollowLink(link);
        return true;
      }
      const tag = tagAtOffset(line.text, offset);
      if (tag) {
        event.preventDefault();
        options.onFollowTag(tag);
        return true;
      }
      return false;
    },
    // Allow file drops by preventing the browser's default (which would
    // navigate to/open the file). Only claim the event when files are present
    // so text drag-drop still works.
    dragover: (event) => {
      if (event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files")) {
        event.preventDefault();
        return true;
      }
      return false;
    },
    drop: (event, view) => {
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0 || view.state.readOnly || !options.onInsertFiles) return false;
      event.preventDefault();
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
      options.onInsertFiles(Array.from(files), pos);
      return true;
    },
    paste: (event, view) => {
      const files = event.clipboardData?.files;
      // Only handle file/image pastes; let CodeMirror handle text paste.
      if (!files || files.length === 0 || view.state.readOnly || !options.onInsertFiles) return false;
      event.preventDefault();
      options.onInsertFiles(Array.from(files), view.state.selection.main.head);
      return true;
    },
  });

  const state = EditorState.create({
    doc: options.doc,
    extensions: [
      history(),
      drawSelection(),
      highlightActiveLine(),
      EditorView.lineWrapping,
      keymap.of([
        { key: "Mod-s", preventDefault: true, run: (view) => { options.onSave(view.state.doc.toString()); return true; } },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      markdown({ base: markdownLanguage, codeLanguages: [] }),
      syntaxHighlighting(highlightStyle),
      autocompletion({ override: [makeCompletionSource(options.completions)] }),
      editorTheme,
      clickHandlers,
      readOnlyComp.of([EditorState.readOnly.of(options.readOnly), EditorView.editable.of(!options.readOnly)]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) options.onDocChanged(u.state.doc.toString());
      }),
    ],
  });

  const view = new EditorView({ state, parent: options.parent });
  let destroyed = false;

  return {
    view,
    setReadOnly: (readOnly) =>
      view.dispatch({
        effects: readOnlyComp.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
      }),
    getDoc: () => view.state.doc.toString(),
    setDoc: (doc) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } }),
    hasSelection: () => {
      const r = view.state.selection.main;
      return r.from !== r.to;
    },
    // copy/cut go through the editor's native clipboard handling via
    // document.execCommand. Unlike navigator.clipboard, this works in
    // insecure contexts (e.g. a LAN IP) and without a permission prompt,
    // running synchronously within the menu-click gesture — CodeMirror's
    // own copy/cut handlers populate the clipboard exactly like Ctrl+C/X.
    copy: () => {
      if (view.state.selection.main.empty) return;
      view.focus();
      try {
        document.execCommand("copy");
      } catch {
        /* nothing more we can do */
      }
    },
    cut: () => {
      if (view.state.readOnly || view.state.selection.main.empty) return;
      view.focus();
      try {
        document.execCommand("cut");
      } catch {
        /* nothing more we can do */
      }
    },
    // Paste still needs the async read API (execCommand("paste") is blocked
    // everywhere); in an insecure context it won't be available, but Ctrl+V
    // continues to work through CodeMirror's native paste handler.
    paste: async () => {
      if (view.state.readOnly || !navigator.clipboard) return;
      let text = "";
      try {
        text = await navigator.clipboard.readText();
      } catch {
        return; // clipboard unavailable / denied
      }
      if (!text) return;
      const { from, to } = view.state.selection.main;
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      view.focus();
    },
    selectAll: () => {
      selectAll(view);
      view.focus();
    },
    focus: () => view.focus(),
    getSelectionText: () => {
      const { from, to } = view.state.selection.main;
      return view.state.sliceDoc(from, to);
    },
    surround: (before, after = before) => {
      if (view.state.readOnly) return;
      const { from, to } = view.state.selection.main;
      const sel = view.state.sliceDoc(from, to);
      // Keep leading/trailing whitespace OUTSIDE the markers: wrapping a
      // whole line that includes its trailing "\n" would otherwise put the
      // closing marker on the next line ("**text\n**"), and Markdown emphasis
      // requires the markers to hug non-space text ("** x **" doesn't render).
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(sel);
      const lead = m ? m[1] : "";
      const core = m ? m[2] : sel;
      const trail = m ? m[3] : "";
      if (!core) {
        // Empty / all-whitespace selection: drop the markers at the caret.
        view.dispatch({
          changes: { from, to, insert: `${before}${after}` },
          selection: { anchor: from + before.length },
        });
      } else {
        const anchor = from + lead.length + before.length;
        view.dispatch({
          changes: { from, to, insert: `${lead}${before}${core}${after}${trail}` },
          selection: { anchor, head: anchor + core.length },
        });
      }
      view.focus();
    },
    toggleLinePrefix: (prefix) => {
      if (view.state.readOnly) return;
      const { from, to } = view.state.selection.main;
      const first = view.state.doc.lineAt(from).number;
      const last = view.state.doc.lineAt(to).number;
      let allPrefixed = true;
      for (let n = first; n <= last; n++) {
        if (!view.state.doc.line(n).text.startsWith(prefix)) {
          allPrefixed = false;
          break;
        }
      }
      const changes: { from: number; to?: number; insert?: string }[] = [];
      for (let n = first; n <= last; n++) {
        const line = view.state.doc.line(n);
        if (allPrefixed) {
          changes.push({ from: line.from, to: line.from + prefix.length, insert: "" });
        } else if (!line.text.startsWith(prefix)) {
          changes.push({ from: line.from, insert: prefix });
        }
      }
      if (changes.length) view.dispatch({ changes });
      view.focus();
    },
    replaceSelection: (text, caretOffset) => {
      // CodeMirror accepts dispatches after destroy without notifying document
      // listeners. An async attachment must fail instead of claiming it saved.
      if (destroyed) throw new Error("Editor was closed. Open the note again to retry attaching.");
      if (view.state.readOnly) return;
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + (caretOffset ?? text.length) },
      });
      view.focus();
    },
    insertBlock: (text, caretOffset) => {
      if (view.state.readOnly) return;
      const { from, to } = view.state.selection.main;
      const lead = from === view.state.doc.lineAt(from).from ? "" : "\n";
      const after = view.state.sliceDoc(to, to + 1);
      const trail = after === "" || after === "\n" ? "" : "\n";
      const insert = lead + text + trail;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + lead.length + (caretOffset ?? text.length) },
      });
      view.focus();
    },
    appendBlock: (text) => {
      if (view.state.readOnly) return;
      const doc = view.state.doc.toString();
      const gap = doc.length === 0 || doc.endsWith("\n\n") ? "" : doc.endsWith("\n") ? "\n" : "\n\n";
      view.dispatch({ changes: { from: view.state.doc.length, insert: gap + text } });
    },
    setCursor: (pos) => {
      const anchor = Math.max(0, Math.min(pos, view.state.doc.length));
      // Scrolled into view, so a cursor moved off screen (an Outline
      // heading) is where the user is taken.
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    },
    destroy: () => {
      destroyed = true;
      view.destroy();
    },
  };
}
