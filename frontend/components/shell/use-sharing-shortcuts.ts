import { usePublishedPageSources } from "@/components/publishing/use-published-page-management";
import { usePublicLinkList, type PublicLinkRow } from "@/components/share/use-public-links";
import { owningRootFor } from "@/lib/explorer-location";
import { notesHref, noteTitleFromPath } from "@/lib/notes/location";
import { SHARING_NAVIGATION, SHARE_QUERY_PARAM } from "@/lib/sharing-navigation";

type Shortcut = { id: string; label: string; href: string; title?: string };
export type SharingShortcuts = {
  items: Shortcut[];
  loading: boolean;
  retry?: () => void;
};

function managementShortcut(link: PublicLinkRow): Shortcut {
  const section = link.kind === "page" ? "Notes" : "Files";
  return {
    id: link.id,
    label: link.filename,
    title: link.filePath,
    href: `${SHARING_NAVIGATION[section].href}?${SHARE_QUERY_PARAM}=${encodeURIComponent(link.id)}`,
  };
}

export function useDownloadShortcuts(): SharingShortcuts {
  const links = usePublicLinkList("download", false);
  return {
    items: links.links.map(managementShortcut),
    loading: links.status === "loading",
    retry: links.status === "error" || links.stale ? links.retry : undefined,
  };
}

export function usePublishedShortcuts(): SharingShortcuts {
  const pages = usePublishedPageSources();
  // Mirror the management page. Its billing-exempt list covers all pages
  // during a lapse, and just other members' pages when publishing is available.
  const includeShares = !!pages.fallback || pages.showOtherMembers;
  const shares = usePublicLinkList("page", !pages.fallback, includeShares);
  const items = pages.livePages.map((page) => {
    const root = pages.roots && owningRootFor(pages.roots, page.filePath, null);
    return {
      id: page.id,
      label: noteTitleFromPath(page.filePath),
      title: page.prettyUrl ?? undefined,
      href: root ? notesHref(root.id, { path: page.filePath }) : SHARING_NAVIGATION.Notes.href,
    };
  });
  const retryShares = shares.status === "error" || shares.stale;
  return {
    items: [...items, ...shares.links.map(managementShortcut)],
    loading: pages.loading || (includeShares && shares.status === "loading"),
    retry: pages.pagesStale || retryShares ? () => {
      if (pages.pagesStale) pages.refreshPages();
      if (retryShares) shares.retry();
    } : undefined,
  };
}
