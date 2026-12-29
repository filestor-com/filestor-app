/**
 * Shapes `GET /api/search` rows for the search palette
 * (docs/design/ui-refresh.md § 5.5): Notes (Markdown files, since any volume
 * can be opened as a vault) and Files, each with a title, snippet segments and
 * a location line. Pure — no React, no data access. The server already
 * filters rows by organization, ACL scope and the requested volume/folder;
 * this only presents what it returned.
 */
import type { SearchResult, StorageRoot } from "./api";
import { relativeToRoot } from "@filestor/shared/paths";
import { parseSnippet, snippetText, type SnippetSegment } from "./search-snippet";

const NOTE_EXT = /\.(md|markdown)$/i;

export type SearchHitKind = "note" | "file";

export interface SearchHit {
  /** Stable key: kind, volume and path. */
  key: string;
  kind: SearchHitKind;
  rootId: string;
  /** The owning volume's path, or null when the volume is not in the list. */
  rootPath: string | null;
  path: string;
  /** The containing folder, as Explorer navigates to it. */
  parentPath: string;
  title: string;
  segments: SnippetSegment[];
  /** "Volume / folder", or the folder path when the volume is unknown. */
  location: string;
}

export interface ShapedSearchResults {
  notes: SearchHit[];
  files: SearchHit[];
}

export function isNoteFileName(name: string): boolean {
  return NOTE_EXT.test(name);
}

/**
 * The folder holding `path`. A volume rooted at `/` on an agent has the path
 * `agent://<id>/`, so its top-level files' parent keeps that trailing slash
 * instead of becoming `agent://<id>` (which no volume owns).
 */
export function parentStoragePath(path: string, rootPath: string | null): string {
  const parent = path.slice(0, path.lastIndexOf("/"));
  if (rootPath && relativeToRoot(rootPath, parent) === null) return rootPath;
  return parent;
}

function locationFor(parentPath: string, root: StorageRoot | undefined): string {
  if (!root) return parentPath;
  const relative = relativeToRoot(root.path, parentPath);
  if (relative === null) return parentPath;
  return relative ? `${root.name} / ${relative}` : root.name;
}

export function shapeSearchResults(results: SearchResult[], roots: StorageRoot[]): ShapedSearchResults {
  const rootsById = new Map(roots.map((root) => [root.id, root]));
  const seen = new Set<string>();
  const shaped: ShapedSearchResults = { notes: [], files: [] };
  for (const result of results) {
    const kind: SearchHitKind = isNoteFileName(result.fileName) ? "note" : "file";
    const key = `${kind}:${result.rootId}:${result.filePath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const root = rootsById.get(result.rootId);
    const rootPath = root?.path ?? null;
    const parentPath = parentStoragePath(result.filePath, rootPath);
    let segments = parseSnippet(result.snippet);
    // Without indexed text the headline falls back to the file name, which
    // the title already shows.
    if (snippetText(segments) === result.fileName) segments = [];
    const hit: SearchHit = {
      key,
      kind,
      rootId: result.rootId,
      rootPath,
      path: result.filePath,
      parentPath,
      title: kind === "note" ? result.fileName.replace(NOTE_EXT, "") : result.fileName,
      segments,
      location: locationFor(parentPath, root),
    };
    (kind === "note" ? shaped.notes : shaped.files).push(hit);
  }
  return shaped;
}
