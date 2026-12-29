"use client";

import { useAppSession } from "@/lib/auth-client";
import { useWorkspaceIdentity } from "@/lib/hooks";
import { ADD_STORAGE_SETTINGS_PATH } from "@/lib/settings-sections";
import { canManageMembers, canManageRoots, effectiveWorkspaceRole } from "@/lib/permissions";

export interface WorkspaceSidebarModel {
  /** The signed-in user and workspace; the sections are keyed by it, so a
   *  new identity starts with its own vaults and no folder expanded
   *  (docs/design/ui-refresh.md Appendix A, Identity). */
  readonly identityKey: string;
  /** Whether the footer shows "Invite members" (§ 4.2): managers only, and
   *  only once the live workspace role has replaced Better Auth's base role
   *  (Appendix A, Workspace role) — an unresolved base `admin` sees nothing. */
  readonly canInviteMembers: boolean;
}

/** The workspace sidebar's ViewModel: its identity key and the
 *  role-dependent items it shows. */
export function useWorkspaceSidebar(): WorkspaceSidebarModel {
  const appSession = useAppSession();
  const session = appSession.data;
  const identityKey = `${session?.user?.id ?? ""}:${session?.session?.activeOrganizationId ?? ""}`;
  return { identityKey, canInviteMembers: canManageMembers(effectiveWorkspaceRole(appSession)) };
}

/** All workspace section headings share the same storage action. */
export function useAddStorageHref() {
  return canManageRoots(useWorkspaceIdentity().role) ? ADD_STORAGE_SETTINGS_PATH : null;
}
