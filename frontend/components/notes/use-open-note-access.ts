"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAccessLost, useFileActions, useForgetLostNote } from "@/lib/hooks";
import { identityTicket } from "@/lib/identity-epoch";
import { useNotesStore } from "@/lib/notes/store";
import { noteSaverScope } from "@/lib/notes/saver-registry";
import type { NoteTab } from "@/lib/notes/types";

/** At most this many access reads at a time. */
const CHECK_CONCURRENCY = 4;

function tabKey(tab: Pick<NoteTab, "rootId" | "path">): string {
  return `${tab.rootId}\u0000${tab.path}`;
}

export interface OpenNoteAccessModel {
  /** Open notes found gone or unreadable while they held unsaved edits:
   *  they stay open read-only so the edits can be copied out. */
  readonly isLost: (tab: Pick<NoteTab, "rootId" | "path">) => boolean;
  /** What to tell the user: each note that is no longer accessible. */
  readonly notice: string | null;
  readonly dismissNotice: () => void;
}

/**
 * The open-note access check (docs/design/ui-refresh.md Appendix A,
 * Identity): note content is never refetched under its editor
 * (`staleTime: Infinity`), so when the Notes page opens and on every window
 * focus each open tab — in every vault — re-checks access with the
 * file-info read. A note that answers 403 or 404 (deleted elsewhere, its
 * group grant revoked) drops its content and leaves its vault's graph and
 * backlinks, and its tab closes with a "no longer accessible" notice. One
 * with unsaved edits stays open read-only instead, so its text can be
 * copied before it is closed, as after a role downgrade. Other failures
 * (offline agent, network) change nothing. One check at a time; a focus
 * during a check runs one more after it. Every step re-checks the identity
 * that started it, so a check never closes the next identity's tabs.
 */
export function useOpenNoteAccess(): OpenNoteAccessModel {
  const files = useFileActions();
  const forget = useForgetLostNote();
  const [lost, setLost] = useState<ReadonlySet<string>>(() => new Set());
  const [lostTitles, setLostTitles] = useState<{ title: string; kept: boolean }[]>([]);
  const running = useRef(false);
  const again = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** The kept notes already told about, read synchronously by checks that
   *  overlap a render. */
  const lostKeys = useRef<ReadonlySet<string>>(lost);
  lostKeys.current = lost;
  const handleLost = useCallback((tab: NoteTab) => {
    const state = useNotesStore.getState();
    if (!state.openTabs.some((open) => tabKey(open) === tabKey(tab))) return;
    // Still lost on a later check: already kept and said once.
    if (lostKeys.current.has(tabKey(tab))) return;
    const kept = state.dirtyPaths.includes(tab.path);
    if (kept) {
      // The editor still owns the unsaved text: keep it, read-only.
      lostKeys.current = new Set(lostKeys.current).add(tabKey(tab));
      setLost((current) => new Set(current).add(tabKey(tab)));
    } else {
      forget(tab.path, tab.rootId);
      state.closeTab(tab.path, tab.rootId);
    }
    setLostTitles((current) => [...current, { title: tab.title, kept }]);
  }, [forget]);

  const check = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      do {
        again.current = false;
        const ticket = identityTicket();
        const tabs = [...useNotesStore.getState().openTabs];
        for (let start = 0; start < tabs.length; start += CHECK_CONCURRENCY) {
          const batch = tabs.slice(start, start + CHECK_CONCURRENCY);
          const results = await Promise.allSettled(batch.map((tab) => files.info(tab.path)));
          if (!ticket.current() || !mounted.current) return;
          results.forEach((result, index) => {
            if (result.status === "rejected" && isAccessLost(result.reason)) handleLost(batch[index]);
          });
        }
      } while (again.current && mounted.current);
    } finally {
      running.current = false;
    }
  }, [files, handleLost]);

  useEffect(() => {
    void check();
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [check]);

  // A kept note leaves the lost set once its tab closes, and only then is it
  // purged: its content, its place in the graph and its unsaved draft (the
  // user had the chance to copy it), so it never reopens from the cache.
  const openTabs = useNotesStore((state) => state.openTabs);
  useEffect(() => {
    if (lost.size === 0) return;
    const open = new Set(openTabs.map(tabKey));
    const closed = [...lost].filter((key) => !open.has(key));
    if (closed.length === 0) return;
    const scope = noteSaverScope();
    for (const key of closed) {
      const [rootId, path] = key.split("\u0000");
      forget(path, rootId);
      scope.cancel(path);
    }
    setLost(new Set([...lost].filter((key) => open.has(key))));
  }, [openTabs, lost, forget]);

  const isLost = useCallback((tab: Pick<NoteTab, "rootId" | "path">) => lost.has(tabKey(tab)), [lost]);
  const notice = useMemo(() => {
    if (lostTitles.length === 0) return null;
    return lostTitles.map(({ title, kept }) => kept
      ? `“${title}” is no longer accessible. Its unsaved changes stay open read-only: copy them before closing it.`
      : `“${title}” is no longer accessible, so its tab was closed.`).join(" ");
  }, [lostTitles]);
  const dismissNotice = useCallback(() => setLostTitles([]), []);
  return { isLost, notice, dismissNotice };
}
