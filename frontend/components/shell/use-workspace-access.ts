"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useAppSession } from "@/lib/auth-client";
import { useWorkspaceOrganizations } from "@/lib/hooks";
import { settingsSection, settingsSectionForPath } from "@/lib/settings-sections";
import { subscribeWorkspaceAccessRefusals, workspaceAccessRefusals } from "@/lib/workspace-access-signal";
import { useWorkspaceSwitch, type WorkspaceSwitchFailure } from "./use-workspace-switch";

/** Settings → Account: the user's own password and two-step
 *  verification, which need no workspace. */
export const ACCOUNT_SETTINGS_PATH = settingsSection("account").href;

/** Whether the shell page at `pathname` needs a usable workspace. Account,
 *  API Tokens and Support are personal even when no workspace is active. */
export function pageNeedsWorkspace(pathname: string | null): boolean {
  const section = settingsSectionForPath(pathname)?.id;
  return pathname !== "/support" && section !== "account" && section !== "api-tokens";
}

export interface WorkspaceChoice {
  readonly id: string;
  readonly name: string;
}

/**
 * Whether the shell's pages may render (docs/design/fix-39-no-active-workspace.md):
 * - `open`: the session's workspace is usable, or not known to be unusable;
 * - `checking`: the session has no workspace and the list is loading;
 * - `unavailable`: the session has no workspace and the list didn't load;
 * - `opening`: the user's only workspace is being made active;
 * - `choose`: the user picks one of several workspaces;
 * - `none`: the user is in no workspace.
 */
export type WorkspaceAccess =
  | { readonly kind: "open" | "checking" | "unavailable" | "none" }
  | { readonly kind: "opening"; readonly workspace: WorkspaceChoice }
  | { readonly kind: "choose"; readonly workspaces: readonly WorkspaceChoice[] };

export interface WorkspaceAccessModel {
  readonly access: WorkspaceAccess;
  /** True while a workspace is being made active. */
  readonly busy: boolean;
  /** The workspace being made active, while busy. */
  readonly target: string | null;
  /** Why making a workspace active failed. */
  readonly failure: WorkspaceSwitchFailure | null;
  /** Makes `workspaceId` active, then loads Home. */
  choose(workspaceId: string): void;
  /** Loads the list again, or retries a failed switch. */
  retry(): void;
}

/**
 * The shell's workspace check (docs/design/fix-39-no-active-workspace.md): it
 * holds the pages back while the session has no usable workspace, makes the
 * user's only workspace active, or offers the user's workspaces to choose
 * from. A request refused for want of a workspace (removed meanwhile) reloads
 * the session and the list, so the same check runs without a page reload.
 * Making a workspace active goes through the one switch command.
 *
 * `enabled` is false under the dev auth bypass and until the session has
 * resolved; the pages are then the shell's concern, and this reads `open`.
 * `required` is false on a page that needs no workspace (`pageNeedsWorkspace`):
 * it reads `open` there and switches nothing, so the page stays.
 */
export function useWorkspaceAccess({ userId, organizationId, enabled, required }: {
  userId: string | null;
  organizationId: string | null;
  enabled: boolean;
  required: boolean;
}): WorkspaceAccessModel {
  const session = useAppSession();
  const list = useWorkspaceOrganizations({ userId, organizationId, enabled });
  const command = useWorkspaceSwitch();
  const refusals = useSyncExternalStore(subscribeWorkspaceAccessRefusals, workspaceAccessRefusals, workspaceAccessRefusals);

  const seen = useRef(refusals);
  const refetchSession = "refetch" in session && typeof session.refetch === "function" ? session.refetch : null;
  const refetchList = list.refetch;
  useEffect(() => {
    if (refusals === seen.current) return;
    seen.current = refusals;
    if (!enabled) return;
    void refetchSession?.();
    void refetchList();
  }, [refusals, enabled, refetchSession, refetchList]);

  const access = decide(enabled && required, organizationId, list.data, list.isError);

  // The only workspace is made active once; a failure waits for Retry.
  const only = access.kind === "opening" ? access.workspace : null;
  const started = useRef<string | null>(null);
  const { switchTo } = command;
  useEffect(() => {
    if (!only || started.current === only.id) return;
    started.current = only.id;
    void switchTo(only.id, only.name);
  }, [only, switchTo]);

  const choose = useCallback((workspaceId: string) => {
    const name = list.data?.find((organization) => organization.id === workspaceId)?.name ?? null;
    void switchTo(workspaceId, name);
  }, [list.data, switchTo]);

  const { retry: retrySwitch } = command;
  const retry = useCallback(() => {
    if (command.phase === "failed") void retrySwitch();
    else void refetchList();
  }, [command.phase, retrySwitch, refetchList]);

  return {
    access,
    busy: command.busy,
    target: command.target?.name ?? null,
    failure: command.phase === "failed" ? command.failure : null,
    choose,
    retry,
  };
}

const OPEN: WorkspaceAccess = { kind: "open" };

function decide(
  enabled: boolean,
  organizationId: string | null,
  organizations: ReadonlyArray<{ id: string; name: string }> | undefined,
  listFailed: boolean,
): WorkspaceAccess {
  if (!enabled) return OPEN;
  if (!organizations) {
    // A named workspace is trusted until the list says otherwise, so pages
    // don't wait for it; with none, there is nothing to render yet.
    if (organizationId !== null) return OPEN;
    return listFailed ? { kind: "unavailable" } : { kind: "checking" };
  }
  if (organizationId !== null && organizations.some((organization) => organization.id === organizationId)) return OPEN;
  const workspaces = organizations.map(({ id, name }) => ({ id, name }));
  if (workspaces.length === 0) return { kind: "none" };
  if (workspaces.length === 1) return { kind: "opening", workspace: workspaces[0]! };
  return { kind: "choose", workspaces };
}
