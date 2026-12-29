"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient, type Query, type QueryClient } from "@tanstack/react-query";
import { advanceIdentityEpoch, advanceRoleEpoch } from "@/lib/identity-epoch";
import { clearPendingNoteAttach } from "@/lib/notes/attach";
import { discardNoteSavesForIdentityChange } from "@/lib/notes/saver-registry";
import { useNotesStore } from "@/lib/notes/store";
import { useExplorerStore } from "@/lib/store";

/** The last signed-in user and workspace in this browser, so a different
 *  account signing in after a reload starts from a clean state too. */
export const LAST_IDENTITY_STORAGE_KEY = "filestor-workspace-identity";

export interface ShellIdentityInput {
  readonly userId: string | null;
  readonly organizationId: string | null;
  /** The session's role. Only a looked-up active-workspace role counts. */
  readonly role: string | null | undefined;
  /** `useAppSession().roleResolved`: whether `role` is the looked-up
   *  active-workspace role rather than Better Auth's base account role
   *  (which can read as `admin` without being a workspace role). */
  readonly roleResolved: boolean;
}

export interface ShellIdentityModel {
  /** True once the current user and workspace's state is in place: shell
   *  pages render only then. */
  readonly ready: boolean;
  /** Changes with the user or workspace; the shell keys its pages by it. */
  readonly scopeKey: string | null;
  /** Advances on every role change of the same user and workspace (not on
   *  resolving the role): pages holding role-scoped local state key by it. */
  readonly roleGeneration: number;
}

function scopeKeyOf(userId: string, organizationId: string | null): string {
  return JSON.stringify([userId, organizationId]);
}

function readLastIdentity(): string | null {
  try {
    return window.localStorage.getItem(LAST_IDENTITY_STORAGE_KEY);
  } catch {
    return null; // blocked site data: treated as a different identity
  }
}

function writeLastIdentity(key: string): void {
  try {
    window.localStorage.setItem(LAST_IDENTITY_STORAGE_KEY, key);
  } catch {
    /* blocked site data: the next load resets once more, which is safe */
  }
}

/**
 * A different user or workspace (docs/design/ui-refresh.md Appendix A,
 * Identity): every workflow of the previous identity becomes stale, its
 * unsaved drafts are discarded, the Explorer store (location, selection,
 * clipboard, dialogs, pending transfers) and the notes state (tabs, scratch
 * pad, dirty paths) reset, the unscoped Explorer → Notes attach handoff is
 * cleared, and the query client is emptied.
 */
export function resetForIdentityChange(client: QueryClient): void {
  advanceIdentityEpoch();
  discardNoteSavesForIdentityChange();
  // The stores reset in memory first; a persisted copy that cannot be
  // written (storage full or blocked) must not stop the rest of the reset.
  for (const reset of [() => useExplorerStore.getState().reset(), () => useNotesStore.getState().reset()]) {
    try {
      reset();
    } catch {
      /* the in-memory state is already reset */
    }
  }
  clearPendingNoteAttach();
  void client.cancelQueries();
  client.clear();
}

/** The content of notes open in a tab (or holding unsaved edits) stays: the
 *  editor owns it, and a dirty draft must survive a role change read-only.
 *  Every other note's content — closed tabs, kind and preview probes — is
 *  dropped, so reopening it asks the server again under the new role. */
function keptAcrossRoleChange(): (query: Query) => boolean {
  const { openTabs, dirtyPaths } = useNotesStore.getState();
  const open = new Set<string>([...openTabs.map((tab) => tab.path), ...dirtyPaths]);
  return (query) => query.queryKey[0] === "note-content" && typeof query.queryKey[1] === "string" && open.has(query.queryKey[1]);
}

/**
 * A role change for the same user and workspace: everything the shell
 * cached is dropped (inactive) or reloaded from empty (active), except the
 * content of notes open in a tab. Stores, drafts and handoffs stay; a downgrade stops writes
 * through the pages' own edit rights.
 */
export function refreshForRoleChange(client: QueryClient): void {
  // Results still in flight from the previous role never land in the cache.
  advanceRoleEpoch();
  const keep = keptAcrossRoleChange();
  const predicate = (query: Query) => !keep(query);
  void client.cancelQueries({ predicate });
  client.removeQueries({ type: "inactive", predicate });
  void client.resetQueries({ type: "active", predicate });
}

/**
 * The shell's identity ViewModel (Appendix A, Identity). Every change of
 * signed-in user or workspace — including one found on load against the
 * previous account in this browser — runs `resetForIdentityChange` before
 * the new identity's pages render; a role-only change runs
 * `refreshForRoleChange` without remounting anything. Both run in a layout
 * effect, before the browser paints the next identity's data.
 */
export function useShellIdentity({ userId, organizationId, role, roleResolved }: ShellIdentityInput): ShellIdentityModel {
  const client = useQueryClient();
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const acknowledgedRole = useRef<string | null>(null);
  const [roleGeneration, setRoleGeneration] = useState(0);
  const scopeKey = userId ? scopeKeyOf(userId, organizationId) : null;
  // Null until the role is looked up: resolving the role is not a change of
  // role, and an unresolved base role never counts as one.
  const current = roleResolved && typeof role === "string" ? role : null;
  const ready = scopeKey !== null && acknowledged === scopeKey;

  useLayoutEffect(() => {
    if (scopeKey === null || acknowledged === scopeKey) return;
    const previous = acknowledged ?? readLastIdentity();
    if (previous !== scopeKey) resetForIdentityChange(client);
    writeLastIdentity(scopeKey);
    // The new scope's first looked-up role is a resolution, not a change.
    acknowledgedRole.current = null;
    setAcknowledged(scopeKey);
  }, [scopeKey, acknowledged, client]);

  useLayoutEffect(() => {
    if (!ready || current === null) return;
    const previous = acknowledgedRole.current;
    acknowledgedRole.current = current;
    // The first looked-up role of this scope is a resolution, not a change.
    if (previous === null || previous === current) return;
    refreshForRoleChange(client);
    // Set in the layout effect, so the keyed pages remount before paint.
    setRoleGeneration((generation) => generation + 1);
  }, [ready, current, client]);

  return { ready, scopeKey: ready ? scopeKey : null, roleGeneration };
}
