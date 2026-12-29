import {
  ac,
  adminRole,
  editor,
  isFileEditorRole,
  isManagerRole,
  isOwnerRoleName,
  ownerRole,
  roles,
  statement,
  viewer,
} from "@filestor/shared/permissions";

export { ac, adminRole, editor, ownerRole, roles, statement, viewer };

// --- UI-side role helpers ---
// Single source of truth for "can this role do X" checks across the app.
// Roles arrive enriched by useAppSession from the member table; callers pass
// `effectiveWorkspaceRole(useAppSession())`, never `session.user.role`.

type RoleInput = string | null | undefined;

/** One of the workspace roles (viewer, editor, admin, owner) — not Better
 *  Auth's base user role, which a session carries until useAppSession's
 *  live active-workspace role arrives. */
export function isWorkspaceRole(role: RoleInput): role is string {
  return typeof role === "string" && Object.prototype.hasOwnProperty.call(roles, role);
}

/** The parts of a `useAppSession()` value the workspace role is read from.
 *  Structural, so this module stays pure (auth-client imports it). */
export interface AppSessionRoleSource {
  readonly roleResolved?: boolean;
  readonly data?: { readonly user?: { readonly role?: string | null } | null } | null;
}

/**
 * The active-workspace role every UI permission decision reads
 * (docs/design/role-resolved-least-privilege.md): the looked-up role once
 * `useAppSession()` reports `roleResolved`, else null — the least privilege,
 * which every `can*` helper below refuses. While the lookup is pending, after
 * it failed, or when the session has no user, `user.role` is Better Auth's
 * base account role, and its `admin` reads as a workspace manager without
 * being one. Never decide from `user.role` directly.
 */
export function effectiveWorkspaceRole(appSession: AppSessionRoleSource | null | undefined): string | null {
  if (appSession?.roleResolved !== true) return null;
  const role = appSession.data?.user?.role;
  return isWorkspaceRole(role) ? role : null;
}

export function canEditFiles(role: RoleInput): boolean {
  // Allowlist, not "anything that isn't a viewer". Before useAppSession's
  // role enrichment resolves — and whenever that fetch fails — the role is
  // Better Auth's base `"user"`, which a denylist treated as a writer: the
  // UI offered upload/rename/delete that the backend then 403'd. Failing
  // closed costs a brief flicker on first paint instead.
  return isFileEditorRole(role);
}

export function canManageMembers(role: RoleInput): boolean {
  return isManagerRole(role);
}

/** Create boards and open the directory's Create board action: workspace
 *  managers (docs/design/board-m1-domain.md, access matrix). The server
 *  decides per board through `capabilities`; this only gates the action. */
export function canCreateBoards(role: RoleInput): boolean {
  return isManagerRole(role);
}

export function canManageRoots(role: RoleInput): boolean {
  return isManagerRole(role);
}

export function canCreateOrganizations(role: RoleInput): boolean {
  return isManagerRole(role);
}

/** Audit-log gate (owner or admin), backed by the cross-runtime role
 * predicate. Kept as a named UI helper so call sites describe intent. */
export function canReadAuditLog(role: RoleInput): boolean {
  return isManagerRole(role);
}

export function isOwner(role: RoleInput): boolean {
  return isOwnerRoleName(role);
}
