"use client";

import { useCallback, useMemo } from "react";
import { useLivePublishedPages, useRoots } from "@/lib/hooks";

/**
 * Whether a note has one of the user's live published pages, for the note
 * page's properties row (docs/design/ui-refresh.md § 5.3): from the one
 * shared live-pages query (`useLivePublishedPages`, keyed by user,
 * organization and role, re-filtered at each expiry and refreshed by
 * publishing and unpublishing), read as the sidebar's published pages group
 * reads it — only once the live role is known and the volumes have
 * answered. Mounted once by the Notes page, so opening another note asks
 * for nothing more.
 *
 * `null` until that is known (the role resolving, the list loading or
 * failed, including a failed refresh of an earlier list), so the row never
 * claims a note is published, or is not, on a guess.
 */
export function usePublishedNotes(): (path: string) => boolean | null {
  const { data: roots } = useRoots();
  const live = useLivePublishedPages({ enabled: roots !== undefined });
  const paths = useMemo(
    // A failed refresh keeps the earlier pages, which may be out of date
    // (a page unpublished elsewhere): that is unknown too.
    () => (live.status === "ready" && !live.error ? new Set(live.pages.map((page) => page.filePath)) : null),
    [live.status, live.error, live.pages],
  );
  return useCallback((path: string) => (paths ? paths.has(path) : null), [paths]);
}
