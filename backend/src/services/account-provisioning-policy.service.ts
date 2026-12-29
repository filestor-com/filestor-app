import { isAppAdminEmail } from "../security";

/** Canonical personal-workspace identity used by Better Auth's session hook
 * and payment-first signup's manual transaction. */
export function personalWorkspaceIdentity(name: string | null | undefined, email: string): {
  name: string;
  slug: string;
} {
  const baseName = (name?.trim() || email.split("@")[0] || "My").toString();
  const slugBase = baseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "workspace";
  return {
    name: `${baseName}'s Workspace`,
    slug: `${slugBase}-${crypto.randomUUID().slice(0, 8)}`,
  };
}

/** App-admin assignment is valid only after inbox ownership is proven. */
export function appRoleForIdentity(email: string, emailVerified: boolean): "app_admin" | "user" {
  return emailVerified && isAppAdminEmail(email) ? "app_admin" : "user";
}

/** Filestor's organization-creation rule, as `canCreateOrganization` in auth.ts
 *  applies it and the F/3 token create reuses it: a user with no membership, or with at
 *  least one membership whose role is exactly `admin` or `owner`, in any
 *  organization. Compound or unknown role strings never qualify. The setup
 *  flow's one-shot in-process allowance is separate and session-only. */
export function mayCreateOrganization(memberships: readonly { role: string }[]): boolean {
  return memberships.length === 0 || memberships.some(row => row.role === "admin" || row.role === "owner");
}
