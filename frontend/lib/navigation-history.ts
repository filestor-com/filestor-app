import { create } from "zustand";

/**
 * The browser history entries the workspace shell has seen in this tab
 * (docs/design/ui-refresh.md § 4.2): the shell records each location it
 * shows, telling a new entry from a move through existing ones (Back or
 * Forward) and from a replacement. Explorer's toolbar Back and Forward are
 * the browser's own, so they are enabled only when the neighbouring entry
 * is an Explorer location. Not persisted: a new shell (after sign-in or a
 * reload) starts from its first location.
 *
 * Each entry carries an id the shell also writes into that browser entry's
 * `history.state` (`HISTORY_ENTRY_FIELD`), so Back and Forward find the very
 * entry they reached even when the same URL appears more than once
 * (A → B → A); the URL is only a fallback for an entry without an id.
 */

/** The field of `history.state` that holds the shell's entry id. */
export const HISTORY_ENTRY_FIELD = "__filestorEntry";

/** A location as the shell records it: path, `?`, then the query in
 *  `URLSearchParams` form, so the same URL always gives the same key. */
export function navigationKey(pathname: string, search: string): string {
  const query = search.startsWith("?") ? search.slice(1) : search;
  return `${pathname}?${new URLSearchParams(query).toString()}`;
}

/** The key of an in-app href such as `/explorer?root=…&path=…`. */
export function hrefKey(href: string): string {
  const cut = href.indexOf("?");
  return cut < 0 ? navigationKey(href, "") : navigationKey(href.slice(0, cut), href.slice(cut));
}

export type NavigationKind = "push" | "pop" | "replace";

export interface HistoryEntry {
  key: string;
  /** The id written into the browser entry's state; null when unknown. */
  id: string | null;
}

interface NavigationHistoryState {
  entries: HistoryEntry[];
  index: number;
  /** Start again from one entry. */
  reset: (key: string, id?: string | null) => void;
  /** Record the location shown: for a pop, `id` is the entry's own id from
   *  the browser's state, when it had one. */
  record: (key: string, kind: NavigationKind, id?: string | null) => void;
}

/** The nearest entry with `key`, looking back first, or -1. */
function nearestByKey(entries: HistoryEntry[], index: number, key: string): number {
  for (let distance = 1; distance < entries.length; distance += 1) {
    if (entries[index - distance]?.key === key) return index - distance;
    if (entries[index + distance]?.key === key) return index + distance;
  }
  return -1;
}

export const useNavigationHistory = create<NavigationHistoryState>()((set, get) => ({
  entries: [],
  index: -1,
  reset: (key, id = null) => set({ entries: [{ key, id }], index: 0 }),
  record: (key, kind, id = null) => {
    const { entries, index } = get();
    if (entries.length === 0 || index < 0) {
      set({ entries: [{ key, id }], index: 0 });
      return;
    }
    if (kind === "pop") {
      const byId = id === null ? -1 : entries.findIndex((entry) => entry.id === id);
      if (byId >= 0) {
        set({ index: byId });
        return;
      }
      if (entries[index].key === key) return;
      const byKey = nearestByKey(entries, index, key);
      // An entry this shell never recorded: start again from it rather than
      // guess what lies around it.
      set(byKey >= 0 ? { index: byKey } : { entries: [{ key, id }], index: 0 });
      return;
    }
    if (entries[index].key === key) return;
    if (kind === "replace") {
      const next = [...entries];
      next[index] = { key, id: id ?? entries[index].id };
      set({ entries: next });
      return;
    }
    const next = [...entries.slice(0, index + 1), { key, id }];
    set({ entries: next, index: next.length - 1 });
  },
}));
