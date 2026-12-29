"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 400;
export const SIDEBAR_DEFAULT_WIDTH = 248;

export interface SidebarLayout {
  readonly width: number;
  readonly collapsed: boolean;
}

const DEFAULT_LAYOUT: SidebarLayout = { width: SIDEBAR_DEFAULT_WIDTH, collapsed: false };

/** One key per user, so people sharing a browser keep their own layout. */
export function sidebarLayoutStorageKey(userId: string): string {
  return `filestor-sidebar:${userId}`;
}

const clampWidth = (width: number) => Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));

/** The stored layout, or the default when there is none, it is malformed, or
 *  site data is blocked (private windows, locked-down browsers). */
export function readSidebarLayout(userId: string | null): SidebarLayout {
  if (!userId) return DEFAULT_LAYOUT;
  try {
    const raw = window.localStorage.getItem(sidebarLayoutStorageKey(userId));
    if (!raw) return DEFAULT_LAYOUT;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_LAYOUT;
    const { width, collapsed } = parsed as { width?: unknown; collapsed?: unknown };
    return {
      width: typeof width === "number" && Number.isFinite(width) ? clampWidth(width) : SIDEBAR_DEFAULT_WIDTH,
      collapsed: collapsed === true,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function writeSidebarLayout(userId: string | null, layout: SidebarLayout): void {
  if (!userId) return;
  try {
    window.localStorage.setItem(sidebarLayoutStorageKey(userId), JSON.stringify(layout));
  } catch {
    /* blocked site data: the layout lasts for this page only */
  }
}

/**
 * The sidebar's width and collapsed state (docs/design/ui-refresh.md § 4.2),
 * remembered per user in this browser. A per-viewer convenience only: when
 * storage is unavailable the sidebar still resizes and collapses for the
 * page's lifetime. Another user signing in reads their own layout.
 */
export function useSidebarLayout(userId: string | null) {
  const [layout, setLayout] = useState<SidebarLayout>(DEFAULT_LAYOUT);
  const owner = useRef(userId);

  // Read after mount (the server has no storage, so the first render uses
  // the default) and again whenever the signed-in user changes.
  useEffect(() => {
    owner.current = userId;
    setLayout(readSidebarLayout(userId));
  }, [userId]);

  const update = useCallback((change: Partial<SidebarLayout>) => {
    setLayout((current) => {
      const next = { ...current, ...change, width: clampWidth(change.width ?? current.width) };
      writeSidebarLayout(owner.current, next);
      return next;
    });
  }, []);

  const setWidth = useCallback((width: number) => update({ width }), [update]);
  const setCollapsed = useCallback((collapsed: boolean) => update({ collapsed }), [update]);

  return { ...layout, setWidth, setCollapsed };
}
