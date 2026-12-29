import {
  ac,
  adminRole,
  editor,
  isManagerRole,
  isOwnerRoleName,
  ownerRole,
  roles,
  statement,
  viewer,
} from "@filestor/shared/permissions";

export { ac, adminRole, editor, ownerRole, roles, statement, viewer };

/**
 * Check if a role name has a given permission.
 * Maps role name string (from member record) to the role object and calls authorize().
 */
export function hasPermission(
  roleName: string,
  permission: Partial<Record<keyof typeof statement, string[]>>,
): boolean {
  const role = roles[roleName as keyof typeof roles];
  if (!role) return false;
  return role.authorize(permission as any).success;
}

/** Owner-or-admin gate for billing surfaces. The role predicate is shared
 *  with the frontend so both runtimes stay aligned. Accepts nullish inputs
 *  (returns false) during session-bootstrap windows. */
export function canManageBilling(roleName: string | null | undefined): boolean {
  return isManagerRole(roleName);
}

/** Owner-only gate. Used for transfer-ownership and plan-tier changes
 *  where admin is intentionally excluded. Same nullish-safe contract as
 *  {@link canManageBilling}. */
export function isOwnerRole(roleName: string | null | undefined): boolean {
  return isOwnerRoleName(roleName);
}
