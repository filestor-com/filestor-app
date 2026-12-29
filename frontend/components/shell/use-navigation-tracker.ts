"use client";

import { useEffect, useRef } from "react";
import {
  HISTORY_ENTRY_FIELD,
  navigationKey,
  useNavigationHistory,
  type NavigationKind,
} from "@/lib/navigation-history";

let sequence = 0;
/** A fresh entry id, unique in this tab across reloads. */
function newEntryId(): string {
  sequence += 1;
  return `${Date.now().toString(36)}-${sequence}`;
}

function entryIdOf(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const id = (state as Record<string, unknown>)[HISTORY_ENTRY_FIELD];
  return typeof id === "string" ? id : null;
}

/** The location key a history write names: its URL, or the current one. */
function keyOfWrite(url: string | URL | null | undefined): string {
  const target = new URL(url == null ? window.location.href : String(url), window.location.href);
  return navigationKey(target.pathname, target.search);
}

/**
 * Every `pushState` / `replaceState` since the shell last recorded a
 * location: the router's own (a `<Link>`, `router.push`, `router.replace` —
 * a permission redirect or Explorer's URL repair alike) and anyone else's.
 * Whether the browser gained an entry or replaced one is then read from
 * what actually happened, never from callers announcing it. The recorder
 * wraps the History methods once, at module load, so it sees writes made
 * before any effect runs (a URL repaired in the page's first layout
 * effect); the router, which patches the same methods later, calls
 * through it.
 *
 * It also gives every entry an id at the source: each push writes a new id
 * into the new entry's state, and a replacement keeps the entry's id when
 * the state it writes has none (the router's own pushes and replacements
 * write fresh states). So every entry the browser can return to — one only
 * a hash changed, which no record stamps, included — carries its id.
 */
const historyWrites: Array<{ key: string; kind: Exclude<NavigationKind, "pop">; id: string | null }> = [];

/** `data` with the entry id written in, when it is a state that can hold
 *  one (a plain object, or none at all). */
function withEntryId(data: unknown, id: string | null): unknown {
  if (id === null) return data;
  if (data == null) return { [HISTORY_ENTRY_FIELD]: id };
  if (typeof data !== "object" || Array.isArray(data)) return data;
  return { ...(data as Record<string, unknown>), [HISTORY_ENTRY_FIELD]: id };
}

function installHistoryRecorder() {
  if (typeof window === "undefined") return;
  const history = window.history as History & { __filestorRecorded?: true };
  if (history.__filestorRecorded) return;
  history.__filestorRecorded = true;
  const push = history.pushState;
  const replace = history.replaceState;
  history.pushState = function pushState(this: History, data: unknown, unused: string, url?: string | URL | null) {
    // A new entry always gets its own id, even from a copy of the current
    // entry's state.
    const id = newEntryId();
    historyWrites.push({ key: keyOfWrite(url), kind: "push", id });
    return push.call(this, withEntryId(data, id), unused, url);
  };
  history.replaceState = function replaceState(this: History, data: unknown, unused: string, url?: string | URL | null) {
    const id = entryIdOf(data) ?? entryIdOf(this.state);
    historyWrites.push({ key: keyOfWrite(url), kind: "replace", id });
    return replace.call(this, withEntryId(data, id), unused, url);
  };
}
installHistoryRecorder();

/** How the browser reached `key`: the last write naming it since the
 *  previous record (a push that a replace then repaired is a replace of the
 *  pushed entry — one entry either way). */
function takeWriteKind(key: string): Exclude<NavigationKind, "pop"> {
  let kind: Exclude<NavigationKind, "pop"> = "push";
  let pushed = false;
  for (const write of historyWrites) {
    // Any push since the last record added a browser entry — a same-page
    // hash push too, so a replacement after it replaces that new entry and
    // the location it lands on is a new one.
    if (write.kind === "push") pushed = true;
    if (write.key === key) kind = write.kind === "replace" && pushed ? "push" : write.kind;
  }
  historyWrites.length = 0;
  return kind;
}


/** Write `id` into the current browser entry's state, keeping the router's
 *  own fields (Next.js passes such a state through untouched). */
function stampCurrentEntry(id: string) {
  const state = window.history.state as Record<string, unknown> | null;
  if (entryIdOf(state) === id) return;
  window.history.replaceState({ ...(state ?? {}), [HISTORY_ENTRY_FIELD]: id }, "");
}

/**
 * Records every location the shell shows in the navigation history
 * (`lib/navigation-history.ts`, docs/design/ui-refresh.md § 4.2). A location
 * reached by a `popstate` (the browser's or Explorer's Back and Forward) is
 * a move to the entry the browser reports — found by the id the shell wrote
 * into that entry's state, so a URL that repeats (A → B → A) never confuses
 * the direction. Otherwise the History writes since the last record say
 * whether the browser gained an entry or replaced the current one; a new
 * entry is stamped with a new id, a replaced one keeps its id. Pops that
 * arrive faster than the router renders resolve to the browser's current
 * entry by its id when the render is where the browser is, else in order
 * (pops rendered one by one). The shell's
 * first location starts the history afresh.
 *
 * `onNavigated` hears how each later location was reached, once it is
 * recorded: a `push` or a `pop` is a navigation the user started (a link,
 * Back or Forward), a `replace` one the app made in place (a landing or a
 * repaired URL), so the shell's drawer closes only on the first two.
 */
export function useNavigationTracker(locationKey: string, onNavigated?: (kind: NavigationKind) => void) {
  const pendingPops = useRef<Array<{ key: string; id: string | null }>>([]);
  const started = useRef(false);
  const notify = useRef(onNavigated);
  notify.current = onNavigated;
  /** A pop recorded before its `popstate` reached the listener below. */
  const recordedEarly = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const key = navigationKey(window.location.pathname, window.location.search);
      const id = entryIdOf(event.state);
      // Already recorded: the router rendered this pop from its own
      // listener, which ran first (see the record below).
      const early = recordedEarly.current;
      recordedEarly.current = null;
      if (id !== null && early?.id === id && early.key === key) return;
      pendingPops.current.push({ key, id });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const history = useNavigationHistory.getState();
    if (!started.current) {
      started.current = true;
      pendingPops.current = [];
      const id = entryIdOf(window.history.state) ?? newEntryId();
      stampCurrentEntry(id);
      history.reset(locationKey, id);
      // Writes before the shell existed belong to history it does not model.
      // (A router write — Explorer repairing its URL — commits after this.)
      historyWrites.length = 0;
      return;
    }
    recordedEarly.current = null;
    const pops = pendingPops.current;
    // Rendering where the browser is: that entry's own id says which pop it
    // is, even when pops coalesced into one render and the URL repeats among
    // them (A → B → A → C, three Backs). Rendering a location the browser
    // has already left (pops rendered one by one): the first pop for it.
    const liveId = navigationKey(window.location.pathname, window.location.search) === locationKey
      ? entryIdOf(window.history.state)
      : null;
    let at = -1;
    if (liveId !== null) {
      for (let i = pops.length - 1; i >= 0; i -= 1) {
        if (pops[i].key === locationKey && pops[i].id === liveId) { at = i; break; }
      }
    }
    if (at < 0) at = pops.findIndex((pop) => pop.key === locationKey);
    let kind: NavigationKind;
    let id: string | null;
    if (at >= 0) {
      kind = "pop";
      id = pops[at].id;
      pendingPops.current = pops.slice(at + 1);
      historyWrites.length = 0;
    } else if (
      liveId !== null
      && liveId !== history.entries[history.index]?.id
      && !historyWrites.some((write) => write.kind === "push" && write.id === liveId)
    ) {
      // A pop this effect has not heard of yet: the router restores Back and
      // Forward from its own `popstate` listener, registered before this
      // one, and React renders that transition — effects included — before
      // the event reaches this listener. The browser entry's own id gives it
      // away: every entry has one (see the recorder), a replacement keeps
      // the current entry's, and a push since the last record names the one
      // it wrote, so any other id is an entry the browser moved to.
      kind = "pop";
      id = liveId;
      recordedEarly.current = { key: locationKey, id: liveId };
      pendingPops.current = [];
      historyWrites.length = 0;
    } else {
      // A pop never rendered (a hash change, a superseded entry) is stale.
      pendingPops.current = [];
      kind = takeWriteKind(locationKey);
      id = kind === "replace" ? history.entries[history.index]?.id ?? newEntryId() : liveId ?? newEntryId();
    }
    history.record(locationKey, kind, id);
    if (kind !== "pop" && id) {
      stampCurrentEntry(id);
      historyWrites.length = 0;
    }
    notify.current?.(kind);
  }, [locationKey]);
}
