// Nested-root visibility (FIX-84, docs/design/fix-84-nested-root-search-notes.md).
// Roots may nest: a bucket-wide root and a restricted root on one of its
// prefixes. File routes authorize a path against the root that owns it, the
// most specific one containing it (RootService.resolveRootAndCanonicalPath).
// Search rows and Notes graphs, though, are built per root, so the wider
// root's index and graph also hold the nested root's files. These helpers
// name the nested roots a viewer can't read wholly, so Search and Notes can
// leave out the wider roots' copies of their content: what the viewer may
// see there comes only from the nested root's own index or graph, under the
// nested root's own ACL. Pure: no repository or storage access.
import type { Root } from "../types";
import type { ReadableScopes } from "./acl.service";

/** Whether `path` is `rootPath` or inside it (an agent rooted at `/` has the
 *  logical path `agent://<id>/`, which already ends in the boundary). */
export function isWithinRootPath(rootPath: string, path: string): boolean {
  if (path === rootPath) return true;
  return path.startsWith(rootPath.endsWith("/") ? rootPath : `${rootPath}/`);
}

/** The roots whose path strictly contains `root`'s, of the same provider. */
function ancestorsOf(roots: readonly Root[], root: Root): Root[] {
  return roots.filter((other) => other.id !== root.id
    && other.provider === root.provider
    && other.path !== root.path
    && isWithinRootPath(other.path, root.path));
}

/** Whether the viewer reads every path of `root`. */
export function readsWholeRoot(scopes: ReadableScopes, root: Root): boolean {
  if (scopes.kind === "all" || scopes.openRoots.includes(root.id)) return true;
  return scopes.restrictedRoots.some((grant) => grant.rootId === root.id && grant.pathPrefixes.includes(""));
}

/** Every nested root the viewer can't read wholly, with the wider roots
 *  that contain it. A writer (`kind: "all"`) has none. */
export function partlyHiddenNestedRoots(scopes: ReadableScopes, roots: readonly Root[]): Array<{ root: Root; ancestors: Root[] }> {
  if (scopes.kind === "all") return [];
  return roots.flatMap((root) => {
    if (readsWholeRoot(scopes, root)) return [];
    const ancestors = ancestorsOf(roots, root);
    return ancestors.length > 0 ? [{ root, ancestors }] : [];
  });
}
