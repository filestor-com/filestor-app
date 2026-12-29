import { createAccessControl } from "better-auth/plugins/access";

/** Browser-safe Better Auth permission declaration shared by both runtimes. */
export const statement = {
  files: ["read", "write"],
  roots: ["manage"],
  users: ["manage"],
  search: ["reindex"],
  organization: ["create", "update", "delete"],
  member: ["create", "update", "delete"],
  invitation: ["create", "cancel"],
  team: ["create", "update", "delete"],
} as const;

export const managerPermissions = statement;

export const ac = createAccessControl(statement);

export const viewer = ac.newRole({ files: ["read"] });
export const editor = ac.newRole({ files: ["read", "write"] });
export const adminRole = ac.newRole(managerPermissions);
export const ownerRole = ac.newRole(managerPermissions);

export const roles = { viewer, editor, admin: adminRole, owner: ownerRole };

export type RoleInput = string | null | undefined;

export function isFileEditorRole(role: RoleInput): boolean {
  return role === "editor" || isManagerRole(role);
}

export function isManagerRole(role: RoleInput): boolean {
  return role === "admin" || role === "owner";
}

export function isOwnerRoleName(role: RoleInput): boolean {
  return role === "owner";
}
