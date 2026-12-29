/** A link as carried by the graph index. The server sends only the resolved
 *  grammar fields — NOT the parse-time `raw`/`index` that the client-side
 *  {@link WikiLink} adds — so this is deliberately narrower than `WikiLink`.
 *  Mirrors `NoteLink` in backend/src/services/notes-parse.ts. */
export interface GraphNoteLink {
  /** Link target without heading/alias, e.g. "folder/Note". */
  target: string;
  /** Heading anchor after "#", or null. */
  heading: string | null;
  /** Display alias after "|", or null. */
  alias: string | null;
}

/** One note in the vault graph index, as returned by GET /api/notes/graph.
 *  `links` carry RAW (unresolved) targets; resolution happens client-side
 *  via lib/notes/resolve.ts so the server stays a thin walker. */
export interface NoteIndexEntry {
  /** Canonical storage path, e.g. "r2://bucket/prefix/folder/Note.md". */
  path: string;
  /** Basename including extension, e.g. "Note.md". */
  name: string;
  /** Root-relative path (no leading slash), e.g. "folder/Note.md". */
  relPath: string;
  /** frontmatter.title ?? first H1 ?? filename-without-extension. */
  title: string;
  links: GraphNoteLink[];
  tags: string[];
  modifiedAt: number;
  size: number;
}

export interface NotesGraphResponse {
  rootId: string;
  generatedAt: number;
  /** True when the vault exceeded the server's note/byte cap and the index
   *  is partial. */
  truncated?: boolean;
  notes: NoteIndexEntry[];
  /** Root-relative paths of every vault directory, including empty ones, so
   *  the sidebar can render empty folders. Optional for resilience against
   *  older cached responses; treat absence as "no extra folders". */
  folders?: string[];
}

/** A note's document kind: a plain markdown note, a Kanban board, a drawing,
 *  or an event calendar. Typed notes open in their dedicated views. */
export type NoteKind = "note" | "board" | "drawing" | "calendar";

/** A tab open in the notes workspace. */
export interface NoteTab {
  /** Canonical storage path of the note. */
  path: string;
  /** Display title (falls back to filename). */
  title: string;
  rootId: string;
  /** Document kind; absent is treated as "note". Derived from the note's
   *  folder when the tab is opened (see lib/notes/kind.ts). */
  kind?: NoteKind;
}
