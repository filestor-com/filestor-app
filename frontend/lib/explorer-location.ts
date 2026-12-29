/**
 * Explorer's location in the URL (docs/design/ui-refresh.md § 4.2): every
 * folder has a shareable `/explorer?root=<root id>&path=<folder path>`, and
 * the URL is the source of the current location. Pure — no React, no data
 * access.
 */
import type { StorageRoot } from "./api";
import { canonicalAbsolutePosixPath, hasDotDotSegment, relativeToRoot } from "@filestor/shared/paths";

export const EXPLORER_ROUTE = "/explorer";

/** The query value, readable: `/` and `:` stay as they are (both are
 *  allowed in a query), everything else is percent-encoded. */
function encodeQueryValue(value: string): string {
  return encodeURIComponent(value).replace(/%2F/gi, "/").replace(/%3A/gi, ":");
}

/** The URL of a folder: the root's id and the folder's full storage path. */
export function explorerHref(rootId: string, path: string): string {
  return `${EXPLORER_ROUTE}?root=${encodeQueryValue(rootId)}&path=${encodeQueryValue(path)}`;
}

/** What an Explorer URL asks for, before it is checked against the roots. */
export interface ExplorerUrlLocation {
  rootId: string | null;
  path: string | null;
}

interface SearchParamsLike {
  get(name: string): string | null;
}

export function parseExplorerLocation(params: SearchParamsLike | null | undefined): ExplorerUrlLocation {
  const rootId = params?.get("root") || null;
  const path = params?.get("path") || null;
  return { rootId, path };
}

/** The same location's canonical URL key, for comparing history entries. */
export function explorerLocationKey(location: ExplorerUrlLocation): string {
  return location.rootId === null && location.path === null
    ? EXPLORER_ROUTE
    : explorerHref(location.rootId ?? "", location.path ?? "");
}

/** Whether `root` owns `path`: it is the root's top or under it, with no
 *  `..` segment that could climb out of it. */
export function rootOwnsPath(root: StorageRoot, path: string): boolean {
  return !hasDotDotSegment(path) && relativeToRoot(root.path, path) !== null;
}

export type ExplorerLocationResolution =
  /** The roots have not loaded, so the URL cannot be checked yet. */
  | { kind: "pending" }
  /** No root is visible: Explorer shows its empty state. */
  | { kind: "empty" }
  /** A valid location. */
  | { kind: "ok"; root: StorageRoot; path: string; href: string }
  /** The URL is replaced before anything shows it: `landing` for a URL
   *  without a root (open the first root's top), `invalid` for a root that
   *  is gone or that does not own the path. */
  | { kind: "replace"; reason: "landing" | "invalid"; href: string };

/**
 * Checks a URL's location against the visible roots (§ 4.2): a root that is
 * gone is replaced with the landing location (the first root's top), a path
 * the root does not own with that root's top, and a URL without a root with
 * the landing location. A URL that already names a root's top keeps its
 * form; nothing else is rewritten.
 */
export function resolveExplorerLocation(
  location: ExplorerUrlLocation,
  roots: StorageRoot[] | undefined,
): ExplorerLocationResolution {
  if (!roots) return { kind: "pending" };
  const first = roots[0];
  if (!first) {
    return location.rootId === null && location.path === null
      ? { kind: "empty" }
      : { kind: "replace", reason: "invalid", href: EXPLORER_ROUTE };
  }
  if (location.rootId === null) {
    return { kind: "replace", reason: "landing", href: explorerHref(first.id, first.path) };
  }
  const root = roots.find((candidate) => candidate.id === location.rootId);
  if (!root) return { kind: "replace", reason: "invalid", href: explorerHref(first.id, first.path) };
  if (location.path === null) return { kind: "replace", reason: "landing", href: explorerHref(root.id, root.path) };
  // `..` never climbs out; everything else is judged in its one spelling.
  const canonical = hasDotDotSegment(location.path) ? null : canonicalFolderPath(root, location.path);
  if (canonical === null || !rootOwnsPath(root, canonical)) {
    return { kind: "replace", reason: "invalid", href: explorerHref(root.id, root.path) };
  }
  if (canonical !== location.path) {
    return { kind: "replace", reason: "landing", href: explorerHref(root.id, canonical) };
  }
  return { kind: "ok", root, path: location.path, href: explorerHref(root.id, location.path) };
}

const AGENT_PATH = /^(agent:\/\/[^/]+)(\/.*)?$/;

/**
 * The one spelling of a folder, as the backend resolves it, so the URL, the
 * store, the listing cache and the tree all name a folder the same way.
 * Agent paths follow `canonicalAgentPath` exactly (the shared
 * `canonicalAbsolutePosixPath`: `//` collapses, `.` drops, no trailing
 * slash except a `/`-rooted volume's top). Bucket paths lose trailing
 * slashes, and `r2://bucket/` is the root's own `r2://bucket`
 * (docs/design/search-root-slash.md). A spelling of the root's top always
 * becomes the root's own `path`.
 */
export function canonicalFolderPath(root: StorageRoot, path: string): string {
  const spell = (value: string) => {
    const agent = root.provider === "agent" ? AGENT_PATH.exec(value) : null;
    return agent ? `${agent[1]}${canonicalAbsolutePosixPath(agent[2] ?? "/")}` : value.replace(/\/+$/, "");
  };
  const canonical = spell(path);
  return canonical === spell(root.path) ? root.path : canonical;
}

/** The folder above `path` in `root`, or null at the root's top. */
export function parentInRoot(root: StorageRoot, path: string): string | null {
  const relative = relativeToRoot(root.path, path);
  if (relative === null || relative === "") return null;
  const trimmed = relative.replace(/\/+$/, "");
  const cut = trimmed.lastIndexOf("/");
  if (cut < 0) return root.path;
  const base = root.path.endsWith("/") ? root.path : `${root.path}/`;
  return `${base}${trimmed.slice(0, cut)}`;
}

/** The breadcrumb for `path`: the root's top, then each folder down to it. */
export function explorerCrumbs(root: Pick<StorageRoot, "name" | "path">, path: string): Array<{ name: string; path: string }> {
  const crumbs = [{ name: root.name, path: root.path }];
  const relative = relativeToRoot(root.path, path);
  if (!relative) return crumbs;
  const base = root.path.endsWith("/") ? root.path : `${root.path}/`;
  // Each crumb is the path up to its segment, cut from the folder's own
  // spelling: an object-storage key may hold `//` (`a//b` is not `a/b`),
  // and an agent path is already canonical.
  let end = 0;
  for (const segment of relative.split("/")) {
    end += segment.length;
    if (segment) crumbs.push({ name: segment, path: `${base}${relative.slice(0, end)}` });
    end += 1;
  }
  return crumbs;
}

/** The root that owns `path`, preferring `preferredRootId` when it does
 *  (overlapping roots), else the most specific owner. */
export function owningRootFor(roots: StorageRoot[], path: string, preferredRootId: string | null): StorageRoot | null {
  const preferred = preferredRootId ? roots.find((root) => root.id === preferredRootId) : undefined;
  if (preferred && rootOwnsPath(preferred, path)) return preferred;
  return roots
    .filter((root) => rootOwnsPath(root, path))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}
