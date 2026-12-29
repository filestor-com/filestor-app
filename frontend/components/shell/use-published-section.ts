"use client";

import { useMemo } from "react";
import { useLivePublishedPages, useRoots } from "@/lib/hooks";
import { owningRootFor } from "@/lib/explorer-location";
import { notesHref, noteTitleFromPath } from "@/lib/notes/location";

/** Where a page whose note no visible vault holds is managed. */
export const PUBLISHING_SETTINGS_HREF = "/settings/publishing";

export interface PublishedItem {
  readonly id: string;
  readonly title: string;
  /** The note in Notes, or Settings → Publishing when no visible vault
   *  holds it. */
  readonly href: string;
  /** The page's public address, when it has a readable one. */
  readonly url: string | null;
}

/**
 * The sidebar's PUBLISHED section (docs/design/ui-refresh.md § 4.2): the
 * user's live pages (not revoked; no expiry or one in the future) from the
 * one shared query (`useLivePublishedPages`), which requests nothing until
 * the live workspace role is known, is keyed by user, organization and role,
 * re-filters at the next expiry and is dropped on an identity change.
 * It is read only once the volumes have answered, and shown only once that
 * list is ready and holds a page, so no empty heading appears and a lapsed
 * workspace (402) shows nothing here.
 */
export function usePublishedSection() {
  const { data: roots } = useRoots();
  // After the volumes answer: a lapsed workspace (402 on the roots, which
  // hands out no data) or one whose access ended asks nothing more, so the
  // sidebar adds no billing-gated request there (Appendix A, Session).
  const live = useLivePublishedPages({ enabled: roots !== undefined });
  const items = useMemo<PublishedItem[]>(() => live.pages.map((page) => {
    const root = roots ? owningRootFor(roots, page.filePath, null) : null;
    return {
      id: page.id,
      title: noteTitleFromPath(page.filePath),
      href: root ? notesHref(root.id, { path: page.filePath }) : PUBLISHING_SETTINGS_HREF,
      url: page.prettyUrl,
    };
  }), [live.pages, roots]);
  return { visible: live.status === "ready" && items.length > 0, items };
}
