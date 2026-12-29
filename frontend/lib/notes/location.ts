/**
 * The Notes location in the URL (docs/design/ui-refresh.md § 4.2): every
 * note and vault view has a shareable `/notes?root=<root id>&path=<note
 * path>&view=<view>`, and the URL is the source of the current location —
 * the vault, the view and the note in front. Pure: no React, no data access.
 */
import type { StorageRoot } from "../api";
import { canonicalFolderPath, rootOwnsPath } from "../explorer-location";
import { isNoteFileName } from "../search-results";
import { hasDotDotSegment } from "@filestor/shared/paths";

export const NOTES_ROUTE = "/notes";

/** The vault views a URL can name. `notes` (the default, never written into
 *  the URL) shows the note tabs; the others are the vault's Graph, daily
 *  notes Calendar and Journal, which show no note. */
export type NotesLocationView = "notes" | "graph" | "calendar" | "journal";

const VIEWS: ReadonlySet<string> = new Set<NotesLocationView>(["notes", "graph", "calendar", "journal"]);

export function isNotesLocationView(value: unknown): value is NotesLocationView {
  return typeof value === "string" && VIEWS.has(value);
}

/** The query value, readable: `/` and `:` stay as they are. */
function encodeQueryValue(value: string): string {
  return encodeURIComponent(value).replace(/%2F/gi, "/").replace(/%3A/gi, ":");
}

/** A folder (including the empty root) explicitly opens the directory,
 *  bypassing the last open note. A note path always opens the editor. */
export function notesHref(rootId: string, { path = null, view = "notes", folder, flat }: {
  path?: string | null;
  view?: NotesLocationView;
  folder?: string;
  flat?: boolean;
} = {}): string {
  let href = `${NOTES_ROUTE}?root=${encodeQueryValue(rootId)}`;
  if (view === "notes" && path) return `${href}&path=${encodeQueryValue(path)}`;
  if (view !== "notes") href += `&view=${view}`;
  if (folder !== undefined) {
    href += `&folder=${encodeQueryValue(folder)}`;
    if (flat && view === "notes") href += "&list=notes";
  }
  return href;
}

/** What a Notes URL asks for, before it is checked against the roots. */
export interface NotesUrlLocation {
  rootId: string | null;
  path: string | null;
  /** As written; checked by `resolveNotesLocation`. */
  view: string | null;
  folder?: string;
  flat?: boolean;
}

interface SearchParamsLike {
  get(name: string): string | null;
}

export function parseNotesLocation(params: SearchParamsLike | null | undefined): NotesUrlLocation {
  return {
    rootId: params?.get("root") || null,
    path: params?.get("path") || null,
    view: params?.get("view") || null,
    folder: params?.get("folder") ?? undefined,
    flat: params?.get("list") === "notes" || undefined,
  };
}

/** Where a bare `/notes` (or one whose vault is gone) goes: the vault and
 *  view last shown in this tab, when that vault is still visible. */
export interface NotesLanding {
  rootId: string | null;
  view: NotesLocationView;
}

export type NotesLocationResolution =
  /** The roots have not loaded, so the URL cannot be checked yet. */
  | { kind: "pending" }
  /** No root is visible: Notes shows its empty state. */
  | { kind: "empty" }
  /** A valid location; `path` is the note in front, if any. */
  | { kind: "ok"; root: StorageRoot; view: NotesLocationView; path: string | null; href: string }
  /** The URL is replaced before anything shows it. */
  | { kind: "replace"; href: string };

/**
 * Checks a URL's location against the visible roots (§ 4.2), before either
 * store shows it:
 * - no vault, or a vault that is gone (deleted, or recreated with a new id):
 *   the landing location — the vault last shown if it is still visible,
 *   else the first root;
 * - an unknown view: the note tabs; a note path with another view: the view
 *   alone;
 * - a note path the vault does not own (outside it, climbing out with `..`,
 *   its top) or that is not a Markdown file: the vault;
 * - a note path spelled another way: its one spelling (`canonicalFolderPath`,
 *   as Explorer's);
 * - the note tabs with no note: the vault's note last in front, when its tab
 *   is still open (`rememberedNote`), so note tabs stay per vault.
 */
export function resolveNotesLocation(
  location: NotesUrlLocation,
  roots: StorageRoot[] | undefined,
  landing: NotesLanding,
  rememberedNote: (rootId: string) => string | null,
): NotesLocationResolution {
  if (!roots) return { kind: "pending" };
  const first = roots[0];
  if (!first) {
    return location.rootId === null && location.path === null && location.view === null
      ? { kind: "empty" }
      : { kind: "replace", href: NOTES_ROUTE };
  }
  const root = location.rootId ? roots.find((candidate) => candidate.id === location.rootId) : undefined;
  if (!root) {
    const target = roots.find((candidate) => candidate.id === landing.rootId) ?? first;
    const view = target.id === landing.rootId ? landing.view : "notes";
    return { kind: "replace", href: notesHref(target.id, { view, path: view === "notes" ? rememberedNote(target.id) : null }) };
  }
  if (location.view !== null && (!isNotesLocationView(location.view) || location.view === "notes")) {
    // `view=notes` is the default's longer spelling; anything else unknown.
    return { kind: "replace", href: notesHref(root.id, { path: location.path }) };
  }
  const view: NotesLocationView = isNotesLocationView(location.view) ? location.view : "notes";
  if (location.folder !== undefined && !location.path) {
    const { folder, flat } = location;
    const href = notesHref(root.id, { folder, flat, view });
    return { kind: "ok", root, view, path: null, href };
  }
  if (view !== "notes") {
    if (location.path !== null) return { kind: "replace", href: notesHref(root.id, { view }) };
    return { kind: "ok", root, view, path: null, href: notesHref(root.id, { view }) };
  }
  if (location.path === null) {
    const remembered = rememberedNote(root.id);
    if (remembered) return { kind: "replace", href: notesHref(root.id, { path: remembered }) };
    return { kind: "ok", root, view, path: null, href: notesHref(root.id) };
  }
  const canonical = hasDotDotSegment(location.path) ? null : canonicalFolderPath(root, location.path);
  if (canonical === null || canonical === root.path || !rootOwnsPath(root, canonical) || !isNoteFileName(canonical)) {
    return { kind: "replace", href: notesHref(root.id) };
  }
  if (canonical !== location.path) return { kind: "replace", href: notesHref(root.id, { path: canonical }) };
  return { kind: "ok", root, view, path: canonical, href: notesHref(root.id, { path: canonical }) };
}

/** A note's title from its path, when the index has none: the file name
 *  without its Markdown extension. */
export function noteTitleFromPath(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.(md|markdown)$/i, "");
}

const VIEW_TITLES: Record<Exclude<NotesLocationView, "notes">, string> = {
  graph: "Graph",
  calendar: "Calendar",
  journal: "Journal",
};

/** The heading of a vault view: Graph, Calendar or Journal. */
export function notesViewTitle(view: Exclude<NotesLocationView, "notes">): string {
  return VIEW_TITLES[view];
}
