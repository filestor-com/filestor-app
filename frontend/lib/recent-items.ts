/**
 * Home's "Jump back in" list (docs/design/ui-refresh.md § 5.1, Appendix A,
 * Recent items): the notes, files and folders a user opened recently, kept
 * in this browser. Pure storage — no React, no data access.
 *
 * - One list per user and organization, under a key holding both ids, so a
 *   workspace switch shows that workspace's list.
 * - An item holds only `{ rootId, path, kind }`: no names, contents or
 *   anything the server did not already let the user open.
 * - Seeing a different signed-in user drops every other user's lists, and
 *   signing out clears them all, so the next person on this browser never
 *   sees them.
 * - Stored data is untrusted: malformed entries are ignored. When site data
 *   is blocked (a private window, a locked-down browser), the list lasts for
 *   this page only.
 *
 * Whether an item is still shown — its root still exists and owns the path,
 * and the file-info read still finds it — is decided by Home's ViewModel.
 */

export type RecentItemKind = "note" | "file" | "folder";

export interface RecentItem {
  readonly rootId: string;
  readonly path: string;
  readonly kind: RecentItemKind;
}

export interface RecentItemsIdentity {
  readonly userId: string;
  readonly organizationId: string;
}

/** At most this many items per user and organization. */
export const RECENT_ITEMS_LIMIT = 8;

const KEY_PREFIX = "filestor-recent-items:";
const MAX_ID_LENGTH = 200;
const MAX_PATH_LENGTH = 4096;
const KINDS: ReadonlySet<string> = new Set<RecentItemKind>(["note", "file", "folder"]);

/** The key of one user's list in one organization. The ids are encoded, so
 *  the separator can never be forged by an id that contains it. */
export function recentItemsStorageKey({ userId, organizationId }: RecentItemsIdentity): string {
  return `${KEY_PREFIX}${encodeURIComponent(userId)}:${encodeURIComponent(organizationId)}`;
}

function userPrefix(userId: string): string {
  return `${KEY_PREFIX}${encodeURIComponent(userId)}:`;
}

/** Identifies an item within one list: the same path under a recreated root
 *  (a new id) is a different item. */
export function recentItemKey(item: Pick<RecentItem, "rootId" | "path">): string {
  return JSON.stringify([item.rootId, item.path]);
}

// --- storage, with an in-page fallback when site data is blocked ---------

const memory = new Map<string, string>();
/** Keys whose last write did not reach storage (blocked, or full while
 *  reads still work): this page's copy in `memory` is the current value. */
const unpersisted = new Set<string>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function getRaw(key: string): string | null {
  if (unpersisted.has(key)) return memory.get(key) ?? null;
  try {
    const store = storage();
    if (store) return store.getItem(key);
  } catch {
    /* blocked: fall through to this page's copy */
  }
  return memory.get(key) ?? null;
}

function setRaw(key: string, value: string): void {
  memory.set(key, value);
  try {
    const store = storage();
    if (!store) throw new Error("no storage");
    store.setItem(key, value);
    unpersisted.delete(key);
  } catch {
    /* blocked or full: this page keeps its copy */
    unpersisted.add(key);
  }
}

function removeRaw(key: string): void {
  memory.delete(key);
  try {
    const store = storage();
    if (!store) throw new Error("no storage");
    store.removeItem(key);
    unpersisted.delete(key);
  } catch {
    /* blocked or failing: for this page the key is gone */
    unpersisted.add(key);
  }
}

function storedKeys(): string[] {
  const keys = new Set<string>([...memory.keys()].filter((key) => key.startsWith(KEY_PREFIX)));
  try {
    const store = storage();
    if (store) {
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (key?.startsWith(KEY_PREFIX)) keys.add(key);
      }
    }
  } catch {
    /* blocked: only this page's copies exist */
  }
  return [...keys];
}

// --- change notification ---------------------------------------------------

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** Calls `listener` whenever any list changes, in this tab or another. */
export function subscribeRecentItems(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

// --- parsing ------------------------------------------------------------------

function isRecentItem(value: unknown): value is RecentItem {
  if (!value || typeof value !== "object") return false;
  const { rootId, path, kind } = value as Record<string, unknown>;
  return typeof rootId === "string" && rootId.length > 0 && rootId.length <= MAX_ID_LENGTH
    && typeof path === "string" && path.length > 0 && path.length <= MAX_PATH_LENGTH
    && typeof kind === "string" && KINDS.has(kind);
}

/** The items in a stored value: valid ones only, each once, newest first,
 *  at most {@link RECENT_ITEMS_LIMIT}. Anything else stored is ignored. */
export function parseRecentItems(raw: string | null): RecentItem[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const items: RecentItem[] = [];
  for (const value of parsed) {
    if (!isRecentItem(value)) continue;
    const key = recentItemKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    // Only the three fields, whatever else the stored object carried.
    items.push({ rootId: value.rootId, path: value.path, kind: value.kind });
    if (items.length === RECENT_ITEMS_LIMIT) break;
  }
  return items;
}

/** The raw stored list of `identity`, for change detection (a string is
 *  stable by value, so it can be a `useSyncExternalStore` snapshot). */
export function readRecentItemsRaw(identity: RecentItemsIdentity): string | null {
  return getRaw(recentItemsStorageKey(identity));
}

export function readRecentItems(identity: RecentItemsIdentity): RecentItem[] {
  return parseRecentItems(readRecentItemsRaw(identity));
}

function write(identity: RecentItemsIdentity, items: RecentItem[]): void {
  const key = recentItemsStorageKey(identity);
  if (items.length === 0) removeRaw(key);
  else setRaw(key, JSON.stringify(items.slice(0, RECENT_ITEMS_LIMIT)));
}

// --- commands --------------------------------------------------------------------

/** Removes every other user's lists from this browser. Returns whether
 *  anything was removed. */
export function dropOtherUsersRecentItems(userId: string): boolean {
  const own = userPrefix(userId);
  const others = storedKeys().filter((key) => !key.startsWith(own));
  for (const key of others) removeRaw(key);
  if (others.length > 0) notify();
  return others.length > 0;
}

/** Puts `item` first in `identity`'s list (moving it up if already there). */
export function recordRecentItem(identity: RecentItemsIdentity, item: RecentItem): void {
  if (!isRecentItem(item)) return;
  dropOtherUsersRecentItems(identity.userId);
  const key = recentItemKey(item);
  const current = readRecentItems(identity);
  if (current[0] && recentItemKey(current[0]) === key && current[0].kind === item.kind) return;
  const next = [{ rootId: item.rootId, path: item.path, kind: item.kind }, ...current.filter((existing) => recentItemKey(existing) !== key)];
  write(identity, next);
  notify();
}

/** Removes the items with these keys from `identity`'s list. */
export function forgetRecentItems(identity: RecentItemsIdentity, keys: Iterable<string>): void {
  const drop = new Set(keys);
  if (drop.size === 0) return;
  const current = readRecentItems(identity);
  const next = current.filter((item) => !drop.has(recentItemKey(item)));
  if (next.length === current.length) return;
  write(identity, next);
  notify();
}

/** Removes every list from this browser (sign-out). */
export function clearRecentItems(): void {
  const keys = storedKeys();
  for (const key of keys) removeRaw(key);
  if (keys.length > 0) notify();
}
