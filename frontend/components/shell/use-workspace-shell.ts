"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useWorkspaceOrganizations } from "@/lib/hooks";
import { useShellIdentity } from "./use-shell-identity";
import { pageNeedsWorkspace, useWorkspaceAccess, type WorkspaceAccessModel } from "./use-workspace-access";

export type WorkspaceShellStatus = "pending" | "signed-out" | "ready";

export interface WorkspaceShellModel {
  /** `pending` until Better Auth has answered whether anyone is signed in
   *  and the identity's state is in place; `signed-out` while the visitor is
   *  being sent to login. Pages render only when `ready`
   *  (docs/design/ui-refresh.md Appendix A, Session and Identity). */
  readonly status: WorkspaceShellStatus;
  /** Changes with the signed-in user or workspace; the shell keys its pages
   *  by it, so nothing mounted for one identity survives into the next. */
  readonly scopeKey: string | null;
  /** See `useShellIdentity`. */
  readonly roleGeneration: number;
  /** The signed-in user's id, for per-user view preferences. */
  readonly userId: string | null;
  /** The active workspace's name, or null until it is known (or when the
   *  dev auth bypass has no Better Auth organization to ask about). */
  readonly workspaceName: string | null;
  /** Whether the session's workspace is usable; pages render only when it
   *  is `open` (docs/design/fix-39-no-active-workspace.md). */
  readonly access: WorkspaceAccessModel;
}

/**
 * The workspace shell's ViewModel (docs/design/ui-refresh.md § 4.1): it
 * resolves the session once for every shell page and sends a signed-out
 * visitor to login, so pages never gate on the session themselves. The dev
 * auth bypass's synthetic session counts as signed in, as before.
 *
 * Nothing here is billing-gated: the workspace name comes from Better Auth's
 * organization list, so a lapsed workspace still reaches Settings → Billing
 * and the Account share-link list (Appendix A, Session).
 */
export function useWorkspaceShell(): WorkspaceShellModel {
  const router = useRouter();
  const pathname = usePathname();
  const sessionState = useAppSession();
  const { data: session, isPending } = sessionState;
  const roleResolved = "roleResolved" in sessionState && sessionState.roleResolved === true;
  const userId = session?.user?.id ?? null;
  const organizationId = session?.session?.activeOrganizationId ?? null;
  const identity = useShellIdentity({ userId, organizationId, role: session?.user?.role, roleResolved });
  const signedIn: WorkspaceShellStatus = isPending ? "pending" : userId ? "ready" : "signed-out";
  const status: WorkspaceShellStatus = signedIn === "ready" && !identity.ready ? "pending" : signedIn;

  useEffect(() => {
    if (status === "signed-out") router.replace("/login");
  }, [status, router]);

  // The dev auth bypass has no Better Auth session to list organizations
  // with, so it does not ask.
  const listed = { userId, organizationId, enabled: AUTH_ENABLED && status === "ready" };
  const organizations = useWorkspaceOrganizations(listed);
  const workspaceName = organizations.data?.find((organization) => organization.id === organizationId)?.name ?? null;
  const access = useWorkspaceAccess({ ...listed, required: pageNeedsWorkspace(pathname) });

  return { status, scopeKey: identity.scopeKey, roleGeneration: identity.roleGeneration, userId, workspaceName, access };
}
