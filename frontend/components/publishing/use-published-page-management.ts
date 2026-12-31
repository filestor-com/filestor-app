import { useLivePublishedPages, useRoots, useWorkspaceIdentity } from "@/lib/hooks";
import { canManageMembers } from "@/lib/permissions";
import { useLinkRevocation } from "@/components/share/use-public-links";

export function usePublishedPageManagement() {
  const { roots, ...pages } = usePublishedPageSources();
  const actions = useLinkRevocation();
  return { ...pages, ...actions };
}

export function usePublishedPageSources() {
  const { role } = useWorkspaceIdentity();
  const roots = useRoots();
  // As in the sidebar, wait for storage before requesting billing-gated URLs.
  // A lapse must leave every revocable page reachable through /api/shares.
  const live = useLivePublishedPages({ enabled: roots.data !== undefined });
  const fallback = roots.isError && !roots.data ? "storage" : live.status === "error" ? "publish" : null;
  return {
    roots: roots.data,
    loading: !fallback && live.status !== "ready",
    fallback,
    showOtherMembers: canManageMembers(role),
    livePages: live.pages,
    pagesStale: live.status === "ready" && live.error !== null,
    refreshPages: live.refetch,
  };
}
