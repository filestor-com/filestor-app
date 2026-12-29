"use client";

import { useActiveShareLinks, useLivePublishedPages } from "@/lib/hooks";
import { useLinkSession } from "./use-link-session";

/**
 * Whether to offer Share and Publish for a path (§ 5.2 selection bar, § 5.3
 * note header): editors and above always; anyone else (a viewer, a creator
 * since demoted) only where they have their own active share link (Share) or
 * live published page (Publish), which the dialog then lets them end. Pass
 * `null` while the entry point is not shown (e.g. a closed context menu), so
 * nothing is requested for rows nobody is looking at.
 */
export function useShareEntry(path: string | null, { note = false }: { note?: boolean } = {}) {
  const { roleResolved, canEdit } = useLinkSession(path);
  const asks = path !== null && roleResolved && !canEdit;
  const mine = useActiveShareLinks(asks ? "mine" : null);
  const live = useLivePublishedPages({ enabled: asks && note });
  const ownLink = mine.links.some((link) => link.filePath === path && link.kind === "download");
  const ownPage = live.pages.some((page) => page.filePath === path);
  return {
    canShare: canEdit || ownLink,
    canPublish: note && (canEdit || ownPage),
  };
}
