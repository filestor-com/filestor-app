"use client";

import { useCallback } from "react";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useWorkspaceOrganizations } from "@/lib/hooks";
import { useWorkspaceSwitch } from "./use-workspace-switch";

export type WorkspaceListStatus = "loading" | "error" | "ready";

export interface WorkspaceSwitcherModel {
  /** False under the dev auth bypass, which has no organizations to list:
   *  the switcher is then a plain label. */
  readonly available: boolean;
  readonly status: WorkspaceListStatus;
  readonly organizations: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** The active workspace's id; null when there is none. */
  readonly activeId: string | null;
  /** The active workspace's name, or null when it is missing from the list
   *  (none chosen, or no longer valid). */
  readonly activeName: string | null;
  /** True while a switch or create runs (from here or Settings). */
  readonly busy: boolean;
  readonly canCreate: boolean;
  reload(): void;
  /** Switches to `organizationId`; choosing the active one does nothing. */
  select(organizationId: string): void;
  create(name: string): void;
}

/**
 * The sidebar's workspace switcher (docs/design/ui-refresh.md § 4.2,
 * Workspace switcher; PR 16c). It reads the signed-in user's organizations
 * itself — Better Auth's list, which needs no active workspace and no billing.
 * When the active workspace is missing or no longer valid, the shell shows
 * the workspace access screen in its place (FIX-39). Switching and
 * creating go through the one command (`useWorkspaceSwitch`), whose progress
 * the shell's switch dialog shows.
 */
export function useWorkspaceSwitcher(): WorkspaceSwitcherModel {
  const { data: session } = useAppSession();
  const userId = session?.user?.id ?? null;
  const activeId = session?.session?.activeOrganizationId ?? null;
  const list = useWorkspaceOrganizations({ userId, organizationId: activeId, enabled: AUTH_ENABLED });
  const command = useWorkspaceSwitch();
  const organizations = list.data ?? [];

  const select = useCallback((organizationId: string) => {
    if (organizationId === activeId) return;
    const name = organizations.find((organization) => organization.id === organizationId)?.name ?? null;
    void command.switchTo(organizationId, name);
  }, [activeId, command, organizations]);

  return {
    available: AUTH_ENABLED,
    status: list.isError && !list.data ? "error" : list.data ? "ready" : "loading",
    organizations: organizations.map(({ id, name }) => ({ id, name })),
    activeId,
    activeName: organizations.find((organization) => organization.id === activeId)?.name ?? null,
    busy: command.busy,
    canCreate: command.canCreate,
    reload: () => { void list.refetch(); },
    select,
    create: (name: string) => { void command.create(name); },
  };
}
