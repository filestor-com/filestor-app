import type { RootService } from "./root.service";
import type { AclRepository } from "./acl-ports";
import { hasPermission } from "../permissions";
import type { Root } from "../types";
import { hasDotDotSegment, relativeToRoot } from "@filestor/shared/paths";

/**
 * Group ACL grants are **read-scope only**. They decide which paths a
 * `viewer` org member can see on a `restricted` root; they never grant
 * writes (write access is org role alone — see `canWriteFiles`) and never
 * restrict editor/admin/owner, who bypass ACL lookup entirely. Every
 * grant is stored with `permission = 'viewer'` (migration 0034 enforces it).
 */
/**
 * What an authenticated user is allowed to read across the org, computed
 * once per request. Org-level admin/editor/owner roles bypass ACL entirely
 * (`{ kind: "all" }`) — same short-circuit as `canWriteFiles`. Viewers
 * carry a per-root partition: every "open" root is wholly readable, and
 * every "restricted" root they touch contributes the set of path prefixes
 * their group ACLs grant. Restricted roots with zero grants are dropped
 * entirely so the caller can skip them in listings/search/`/api/roots`.
 *
 * The `""` prefix represents a whole-root grant — call sites must treat
 * it as "any path inside this root is readable".
 */
export type ReadableScopes =
  | { kind: "all" }
  | {
      kind: "scoped";
      openRoots: string[];
      /** `rootPath` is the root's full logical path (e.g.
       *  `agent://<id>/srv/shared` or `r2://bucket/prefix`). Search SQL
       *  composes `rootPath + "/" + prefix` to build absolute LIKE
       *  patterns against `search_index.file_path`. */
      restrictedRoots: Array<{ rootId: string; rootPath: string; pathPrefixes: string[] }>;
    };

export class AclService {
  constructor(
    private rootService: RootService,
    private aclRepository: AclRepository,
  ) {}

  /**
   * Whether any of the user's group grants on `root` covers `canonicalPath`.
   *
   * Matching rule: a grant covers `canonicalPath` iff its `path` is either
   * `""` (whole root) OR the requested path equals or is a descendant of
   * that folder. Sub-folder grants do NOT walk upwards — `path =
   * "team/reports"` does not grant access to `team` itself.
   *
   * Callers must pass the SAME canonical form the filesystem layer uses
   * (resolveRootAndCanonicalPath): matching the raw string while storage
   * acts on a canonicalized one would let a path like `team/../private`
   * slip past a grant on `team`.
   */
  private async hasCoveringGrant(userId: string, root: Root, canonicalPath: string): Promise<boolean> {
    const relativePath = relativeToRoot(root.path, canonicalPath);
    if (relativePath === null) return false;

    // Defense in depth: stored ACL paths are already `..`-free
    // (normalizeAclPath), and canonicalization strips `..` from the
    // request side — but if a future code path bypasses canonicalization
    // we still want the ACL match to fail closed.
    if (hasDotDotSegment(relativePath)) return false;

    const rows = await this.aclRepository.listGrantsForUserOnRoot(userId, root.id);
    return rows.some((row) => coversPath(row.path, relativePath));
  }

  /** The groups whose grants cover `canonicalPath` on `root` (a grant on
   *  the path or an ancestor folder). Used to preselect a copy's audience;
   *  never expanded into member grants. */
  async groupsCoveringPath(root: Root, canonicalPath: string): Promise<string[]> {
    const relativePath = relativeToRoot(root.path, canonicalPath);
    if (relativePath === null || hasDotDotSegment(relativePath)) return [];
    const rows = await this.aclRepository.listGroupGrantsOnRoot(root.id);
    return [...new Set(rows.filter((row) => coversPath(row.path, relativePath)).map((row) => row.groupId))].sort();
  }

  /**
   * Returns whether `requestedPath` is readable for `(userId, roleName)`.
   * Mirrors the role-first ordering from `canWriteFiles`: org-level
   * write-permission roles (editor/admin/owner) bypass ACL entirely; only
   * the viewer role consults read_mode + group_acl.
   *
   * Open roots are always readable; restricted roots require a group
   * grant that covers the path or one of its ancestor folders.
   */
  async canReadPath(
    organizationId: string,
    userId: string,
    roleName: string,
    requestedPath: string,
    knownRoots?: Root[],
  ): Promise<boolean> {
    if (hasPermission(roleName, { files: ["write"] })) return true;
    const resolved = knownRoots
      ? this.rootService.resolveRootAndCanonicalPathFromRoots(knownRoots, requestedPath)
      : await this.rootService.resolveRootAndCanonicalPath(organizationId, requestedPath);
    if (!resolved) return false;
    if (resolved.root.readMode === "open") return true;
    return this.hasCoveringGrant(userId, resolved.root, resolved.canonicalPath);
  }

  /**
   * Computes the user's read scope across every root in the org in one
   * pass, designed to be called once per request and passed into search
   * (the ACL filter compiles directly off this shape) and into
   * `/api/roots` (so restricted roots without grants are hidden).
   *
   * NOTE: viewers with many narrow prefix grants in a restricted root
   * produce a long OR-chain in search's WHERE. Encourage admins to grant
   * whole-folder rather than per-file ACLs to keep search planner cost
   * predictable.
   */
  async getReadableScopes(
    organizationId: string,
    userId: string,
    roleName: string,
    knownRoots?: Root[],
  ): Promise<ReadableScopes> {
    if (hasPermission(roleName, { files: ["write"] })) return { kind: "all" };

    const roots = knownRoots ?? await this.rootService.listByOrganization(organizationId);
    const openRoots: string[] = [];
    const restrictedRootIds: string[] = [];
    for (const r of roots) {
      if (r.readMode === "open") openRoots.push(r.id);
      else restrictedRootIds.push(r.id);
    }

    if (restrictedRootIds.length === 0) {
      return { kind: "scoped", openRoots, restrictedRoots: [] };
    }

    // Pull every prefix grant for this user across every restricted root
    // in one query.
    const grantRows = await this.aclRepository.listGrantPathsForUser(userId);

    const byRoot = new Map<string, Set<string>>();
    for (const row of grantRows) {
      if (!restrictedRootIds.includes(row.rootId)) continue;
      const set = byRoot.get(row.rootId) ?? new Set<string>();
      set.add(row.path);
      byRoot.set(row.rootId, set);
    }

    const restrictedRoots: Array<{ rootId: string; rootPath: string; pathPrefixes: string[] }> = [];
    const rootById = new Map(roots.map((r) => [r.id, r]));
    for (const [rootId, prefixes] of byRoot) {
      const rootRow = rootById.get(rootId);
      if (!rootRow) continue;
      restrictedRoots.push({ rootId, rootPath: rootRow.path, pathPrefixes: [...prefixes] });
    }
    return { kind: "scoped", openRoots, restrictedRoots };
  }

}

/**
 * Pure helper for directory-listing filtering: returns true if the listed
 * entry should be visible given the user's prefix grants in that root.
 *
 * Visibility on a restricted root is "any of three relationships":
 *   - entry equals a granted prefix (you can list the granted folder itself)
 *   - entry descends from a granted prefix (everything under your grant)
 *   - entry is an ancestor of a granted prefix (so the user can navigate
 *     INTO their granted folder from the root listing — e.g., listing `/`
 *     with a `team/reports` grant shows `team`)
 *
 * The `""` prefix (whole-root grant) collapses to "always visible".
 */
export function isPrefixVisible(entryRelativePath: string, grantedPrefixes: string[]): boolean {
  for (const prefix of grantedPrefixes) {
    if (prefix === "") return true;
    if (entryRelativePath === prefix) return true;
    if (entryRelativePath.startsWith(`${prefix}/`)) return true;
    if (prefix.startsWith(`${entryRelativePath}/`)) return true;
  }
  return false;
}

function coversPath(aclPath: string, requestedRelative: string): boolean {
  if (aclPath === "") return true;
  if (aclPath === requestedRelative) return true;
  return requestedRelative.startsWith(`${aclPath}/`);
}
