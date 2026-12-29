import type { StorageRoot } from "./api";
import { relativeToRoot } from "@filestor/shared/paths";

/** Longest-prefix match: the root whose `path` owns `path`. Shared by the
 *  explorer/access dialogs so "which root owns this path" can never be
 *  computed differently in different dialogs. Overlapping roots resolve as
 *  the backend resolves them (`RootService.resolveRootAndCanonicalPathFromRoots`):
 *  the most specific prefix, and between roots with the same path, the
 *  lowest id — so the client names the root whose contents the server
 *  actually serves for `path`. */
export function findOwningRoot(
  roots: readonly StorageRoot[],
  path: string | null | undefined,
): StorageRoot | null {
  if (!path) return null;
  return roots
    .filter((root) => relativeToRoot(root.path, path) !== null)
    .sort((a, b) => b.path.length - a.path.length || a.id.localeCompare(b.id))[0] ?? null;
}
