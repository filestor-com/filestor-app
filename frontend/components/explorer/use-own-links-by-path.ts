"use client";

import { useMemo } from "react";
import { useActiveShareLinks } from "@/lib/hooks";

/** What the user has shared of one file: their active share links, and
 *  whether it is a live published page of theirs. */
export interface OwnLinks {
  links: number;
  published: boolean;
}

export interface OwnLinksByPath {
  /** Whether to show the Shared column: the user has an active link. */
  show: boolean;
  /** The user's active links by file path. */
  byPath: ReadonlyMap<string, OwnLinks>;
}

const NONE: ReadonlyMap<string, OwnLinks> = new Map();

/**
 * The Table's Shared column (docs/design/ui-refresh.md § 5.2): the user's
 * own active links — not revoked, not expired — from the one shared list
 * (`useActiveShareLinks("mine")`, § 4.2), which is keyed by user,
 * organization and role, dropped when the identity changes, updated at once
 * by a revoke or a new link and re-filtered at the next expiry (with a
 * bounded timer, Appendix A, Timers). Read once for the whole table, never
 * per row. The column shows only for someone who has a link.
 */
export function useOwnLinksByPath(): OwnLinksByPath {
  const { status, links } = useActiveShareLinks("mine");
  return useMemo(() => {
    if (status !== "ready" || links.length === 0) return { show: false, byPath: NONE };
    const byPath = new Map<string, OwnLinks>();
    for (const link of links) {
      const own = byPath.get(link.filePath) ?? { links: 0, published: false };
      if (link.kind === "page") own.published = true;
      else own.links += 1;
      byPath.set(link.filePath, own);
    }
    return { show: true, byPath };
  }, [status, links]);
}
