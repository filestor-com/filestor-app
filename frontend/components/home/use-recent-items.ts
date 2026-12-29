"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { relativeToRoot, storageBasename } from "@filestor/shared/paths";
import { useFileActions, useRoots, useWorkspaceIdentity } from "@/lib/hooks";
import type { StorageRoot } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { owningRootFor, rootOwnsPath } from "@/lib/explorer-location";
import {
  dropOtherUsersRecentItems,
  forgetRecentItems,
  parseRecentItems,
  readRecentItemsRaw,
  recentItemKey,
  recordRecentItem,
  RECENT_ITEMS_LIMIT,
  subscribeRecentItems,
  type RecentItem,
  type RecentItemKind,
  type RecentItemsIdentity,
} from "@/lib/recent-items";

/** How many file-info checks run at once ("a few at a time", Appendix A). */
export const RECENT_ITEM_CHECK_CONCURRENCY = 3;

/** `checking` until its file-info read answers; `unavailable` when that read
 *  failed for any reason other than not-found or denied (an offline agent, a
 *  network error, a lapsed workspace). */
export type RecentEntryStatus = "checking" | "ready" | "unavailable";

export interface RecentEntry {
  readonly key: string;
  readonly item: RecentItem;
  readonly root: StorageRoot;
  /** The file or folder name (a note without its extension). */
  readonly name: string;
  /** Volume and parent folder, e.g. "Handbook / team". */
  readonly location: string;
  readonly status: RecentEntryStatus;
}

type CheckOutcome = "ready" | "unavailable" | "gone";

function storageIdentity(userId: string | null, organizationId: string | null): RecentItemsIdentity | null {
  return userId && organizationId ? { userId, organizationId } : null;
}

/** The signed-in user and active workspace whose list is read and written,
 *  and the full identity (with the resolved role) its data is keyed by. */
function useRecentItemsIdentity() {
  const workspace = useWorkspaceIdentity();
  const { userId, organizationId, role } = workspace;
  const identity = useMemo(() => storageIdentity(userId, organizationId), [userId, organizationId]);
  return { identity, role, workspace };
}

/**
 * Records what the user opens for Home's "Jump back in" (docs/design/
 * ui-refresh.md § 5.1). `record` keeps an item only when a volume the
 * signed-in identity can see owns its path — read from the identity-keyed
 * volume list, never another identity's cache — and a volume's own top
 * folder is not recorded (Home lists the volumes under Storage). Returns
 * whether it recorded.
 */
export function useRecentItemRecorder() {
  const { identity } = useRecentItemsIdentity();
  // The shell's volumes, keyed by user and workspace (a role change
  // refreshes them through the shell), never another identity's cache.
  const { data: roots } = useRoots();
  const owner = identity ? `${identity.userId}\n${identity.organizationId}` : null;
  /** Opens that arrived before this identity's volumes did; recorded once
   *  they load, and dropped if the identity changes first. */
  const pending = useRef<Array<{ owner: string; path: string; kind: RecentItemKind; rootId: string | null }>>([]);

  const recordWith = useCallback((list: readonly StorageRoot[], target: RecentItemsIdentity, path: string, kind: RecentItemKind, rootId: string | null): boolean => {
    // The volume the open happened in when it still owns the path
    // (overlapping volumes), else the most specific owner.
    const root = owningRootFor([...list], path, rootId);
    if (!root) return false;
    if (relativeToRoot(root.path, path) === "") return false;
    recordRecentItem(target, { rootId: root.id, path, kind });
    return true;
  }, []);

  useEffect(() => {
    if (!identity || !roots || !owner) return;
    const queued = pending.current;
    pending.current = [];
    for (const open of queued) {
      if (open.owner === owner) recordWith(roots, identity, open.path, open.kind, open.rootId);
    }
  }, [identity, owner, roots, recordWith]);

  return useCallback((path: string, kind: RecentItemKind, rootId: string | null = null): boolean => {
    if (!identity || !owner) return false;
    if (!roots) {
      // Keep it for this identity only, newest last, bounded like the list.
      pending.current = [...pending.current.filter((open) => open.owner === owner && open.path !== path), { owner, path, kind, rootId }]
        .slice(-RECENT_ITEMS_LIMIT);
      return false;
    }
    return recordWith(roots, identity, path, kind, rootId);
  }, [identity, owner, roots, recordWith]);
}

/** Records `path` each time it becomes the opened folder or note within one
 *  identity, as soon as the volumes it needs are known. */
export function useRecordOpenedItem(path: string | null, kind: RecentItemKind, rootId: string | null = null) {
  const record = useRecentItemRecorder();
  const recordRef = useRef(record);
  recordRef.current = record;
  const rootIdRef = useRef(rootId);
  rootIdRef.current = rootId;
  const { identity } = useRecentItemsIdentity();
  const owner = identity ? `${identity.userId}\n${identity.organizationId}` : null;
  /** The last path seen, and for whom. An open is a new path within one
   *  identity (or the first one seen on mount); a change of user or
   *  workspace under an unchanged path is not, so a folder or note still
   *  showing from the previous workspace is never recorded in the next one.
   *  (The shell also resets those stores on such a change, #518.) */
  // The location is the path in its volume: the same folder opened under
  // another overlapping volume is a new open.
  const seen = useRef<{ owner: string | null; path: string | null; rootId: string | null } | null>(null);
  useEffect(() => {
    const previous = seen.current;
    seen.current = { owner, path, rootId };
    if (!owner || !path) return;
    if (previous && previous.owner !== null && previous.owner !== owner) return;
    if (previous && previous.path === path && previous.rootId === rootId) return;
    // Waits for this identity's volumes inside the recorder when needed.
    recordRef.current(path, kind, rootIdRef.current);
  }, [owner, path, kind, rootId]);
}

function subscribe(onChange: () => void) {
  return subscribeRecentItems(onChange);
}

function displayName(item: RecentItem): string {
  const base = storageBasename(item.path);
  return item.kind === "note" ? base.replace(/\.(md|markdown)$/i, "") : base;
}

function locationOf(root: StorageRoot, path: string): string {
  const relative = relativeToRoot(root.path, path) ?? "";
  const slash = relative.lastIndexOf("/");
  return slash > 0 ? `${root.name} / ${relative.slice(0, slash)}` : root.name;
}

/** One stored entry's check: its root, path and kind. */
function checkKey(item: RecentItem): string {
  return `${recentItemKey(item)}\n${item.kind}`;
}

/** Does the file-info answer still describe the recorded item? A folder
 *  replaced by a file at the same path (or the reverse) is not it. */
function matchesKind(item: RecentItem, type: string | undefined): boolean {
  return item.kind === "folder" ? type === "directory" : type !== "directory";
}

/**
 * Home's "Jump back in" ViewModel (docs/design/ui-refresh.md § 5.1,
 * Appendix A, Recent items). It reads the signed-in user's list for the
 * active workspace and shows an item only while a volume the user can see
 * (`roots`, keyed by identity) still has its recorded id and owns its path,
 * so an item under a volume deleted and recreated at the same path never
 * shows. Each shown item is then checked with the file-info read, at most
 * {@link RECENT_ITEM_CHECK_CONCURRENCY} at a time: a confirmed not-found or
 * denial removes it, any other failure shows it as unavailable.
 *
 * Checks belong to the identity they ran for: a change of user, workspace or
 * role aborts those in flight and discards their results, as does unmounting.
 * Seeing a different user drops every other user's stored lists.
 */
export function useRecentItems({ roots, rootsLoaded }: {
  /** The volumes the signed-in identity can see. */
  roots: readonly StorageRoot[] | undefined;
  /** Whether `roots` is a successful answer for the current identity. */
  rootsLoaded: boolean;
}) {
  const { identity, role } = useRecentItemsIdentity();
  const files = useFileActions();
  const raw = useSyncExternalStore(
    subscribe,
    () => (identity ? readRecentItemsRaw(identity) : null),
    () => null,
  );
  const items = useMemo(() => parseRecentItems(raw), [raw]);

  // Another person's lists never stay in this browser once someone else
  // signs in here, even without a sign-out in between.
  useEffect(() => {
    if (identity) dropOtherUsersRecentItems(identity.userId);
  }, [identity]);

  // Shown: the recorded volume still exists and still owns the path. Once the
  // volumes have loaded, an item whose volume is gone (deleted, or no longer
  // visible to this user) is removed; the server has confirmed it is not
  // there for them.
  const { shown, orphaned } = useMemo(() => {
    const shownItems: Array<{ item: RecentItem; root: StorageRoot }> = [];
    const orphanedKeys: string[] = [];
    if (!rootsLoaded || !roots) return { shown: shownItems, orphaned: orphanedKeys };
    for (const item of items) {
      // The recorded volume itself, still listed and still owning the path
      // (with overlapping volumes it need not be the most specific one).
      const owner = roots.find((root) => root.id === item.rootId);
      if (owner && rootOwnsPath(owner, item.path)) shownItems.push({ item, root: owner });
      else orphanedKeys.push(recentItemKey(item));
    }
    return { shown: shownItems, orphaned: orphanedKeys };
  }, [items, roots, rootsLoaded]);

  useEffect(() => {
    if (identity && orphaned.length > 0) forgetRecentItems(identity, orphaned);
  }, [identity, orphaned]);

  // --- checks ---------------------------------------------------------------
  // A check belongs to one stored entry: its root, path and kind. An entry
  // that leaves the list forgets its check, so one recorded again (by another
  // tab, or with another kind) is checked afresh and never inherits a result.
  const checkIdentity = identity ? `${identity.userId}\n${identity.organizationId}\n${role ?? ""}` : null;
  const [results, setResults] = useState<{ owner: string | null; byKey: Record<string, Exclude<CheckOutcome, "gone">> }>({ owner: null, byKey: {} });
  const pool = useRef<{
    owner: string;
    identity: RecentItemsIdentity;
    controller: AbortController;
    /** Check key → the ticket of its current check. */
    started: Map<string, number>;
    nextTicket: number;
    queue: Array<{ item: RecentItem; ticket: number }>;
    active: number;
  } | null>(null);
  const shownChecks = shown.map(({ item }) => checkKey(item));
  const shownKeys = useRef<Set<string>>(new Set());
  shownKeys.current = new Set(shownChecks);

  const pump = useCallback(() => {
    const current = pool.current;
    if (!current) return;
    while (current.active < RECENT_ITEM_CHECK_CONCURRENCY && current.queue.length > 0) {
      const { item, ticket } = current.queue.shift()!;
      const key = checkKey(item);
      // Removed, no longer shown or re-queued while it waited: nothing to check.
      if (!shownKeys.current.has(key) || current.started.get(key) !== ticket) continue;
      current.active += 1;
      const { signal } = current.controller;
      void files.info(item.path, { signal })
        .then((entry): CheckOutcome => (matchesKind(item, entry?.type) ? "ready" : "gone"))
        .catch((error: unknown): CheckOutcome | null => {
          if (signal.aborted) return null;
          if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return "gone";
          return "unavailable";
        })
        .then((outcome) => {
          // A result for an earlier identity, after unmount, or for an entry
          // since removed or recorded again, is dropped.
          if (!outcome || signal.aborted || pool.current !== current || current.started.get(key) !== ticket) return;
          if (outcome === "gone") {
            // Its removal from the list then forgets this check.
            forgetRecentItems(current.identity, [recentItemKey(item)]);
            return;
          }
          setResults((previous) => ({
            owner: current.owner,
            byKey: { ...(previous.owner === current.owner ? previous.byKey : {}), [key]: outcome },
          }));
        })
        .finally(() => {
          current.active -= 1;
          if (pool.current === current && !signal.aborted) pump();
        });
    }
  }, [files]);

  const enqueue = useCallback((item: RecentItem) => {
    const current = pool.current;
    if (!current) return;
    const ticket = current.nextTicket;
    current.nextTicket += 1;
    current.started.set(checkKey(item), ticket);
    current.queue.push({ item, ticket });
  }, []);

  // One pool per identity; a new identity, or unmounting, aborts the old one.
  useEffect(() => {
    if (!checkIdentity || !identity) return;
    const controller = new AbortController();
    pool.current = { owner: checkIdentity, identity, controller, started: new Map(), nextTicket: 0, queue: [], active: 0 };
    return () => {
      controller.abort();
      pool.current = null;
    };
  }, [checkIdentity, identity]);

  const shownSignature = shownChecks.join("\n\n");
  useEffect(() => {
    const current = pool.current;
    if (!current || current.owner !== checkIdentity) return;
    const present = new Set(shownChecks);
    const departed = [...current.started.keys()].filter((key) => !present.has(key));
    for (const key of departed) current.started.delete(key);
    if (departed.length > 0) {
      setResults((previous) => {
        if (previous.owner !== checkIdentity) return previous;
        const next = { ...previous.byKey };
        for (const key of departed) delete next[key];
        return { owner: previous.owner, byKey: next };
      });
    }
    for (const { item } of shown) {
      if (!current.started.has(checkKey(item))) enqueue(item);
    }
    pump();
    // `shown` is read through its signature: a re-render with the same items
    // starts nothing new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkIdentity, shownSignature, pump, enqueue]);

  const byKey = results.owner === checkIdentity ? results.byKey : {};
  const entries: RecentEntry[] = shown.map(({ item, root }) => ({
    key: recentItemKey(item),
    item,
    root,
    name: displayName(item),
    location: locationOf(root, item.path),
    status: byKey[checkKey(item)] ?? "checking",
  }));

  /** Check the unavailable items again. */
  const recheck = useCallback(() => {
    const current = pool.current;
    if (!current || current.owner !== checkIdentity) return;
    const retry = shown.filter(({ item }) => byKey[checkKey(item)] === "unavailable");
    if (retry.length === 0) return;
    setResults((previous) => {
      if (previous.owner !== checkIdentity) return previous;
      const next = { ...previous.byKey };
      for (const { item } of retry) delete next[checkKey(item)];
      return { owner: previous.owner, byKey: next };
    });
    for (const { item } of retry) enqueue(item);
    pump();
  }, [checkIdentity, shown, byKey, pump, enqueue]);

  return { entries, recheck };
}
