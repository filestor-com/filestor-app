"use client";

import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { BOARD_PAGE_MAX, type BoardIssue } from "@filestor/shared/boards";
import { useDraftRead, useIssues } from "./use-issues";

export function useCardLinks(board: string, issues: readonly BoardIssue[]) {
  const { prefix, api, ready } = useIssues();
  const ids = issues.filter((item) => !item.archivedAt).map((item) => item.id);
  const batches = Array.from({ length: Math.ceil(ids.length / BOARD_PAGE_MAX) }, (_, i) =>
    ids.slice(i * BOARD_PAGE_MAX, (i + 1) * BOARD_PAGE_MAX));
  const results = useQueries({ queries: batches.map((batch) => ({
    queryKey: [...prefix, "cards", board, batch],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.cardLinks(board, batch, signal),
    enabled: ready && !!board, retry: false, refetchOnWindowFocus: true,
  })) });
  const keys = new Map<string, string[]>();
  for (const result of results) {
    if (result.isError) continue;
    for (const row of result.data ?? []) {
      if (row.items.length) keys.set(row.issueId, row.items.map((item) => item.key));
    }
  }
  return keys;
}

export function useLinkedTickets(board: string, issue: string, archiveRev: string) {
  const { prefix, api, ready } = useIssues();
  const result = useQuery({
    queryKey: [...prefix, "links", board, issue, archiveRev],
    queryFn: ({ signal }) => api.links(board, issue, signal),
    enabled: ready, retry: false, refetchOnWindowFocus: true,
  });
  const { failed, stale } = useDraftRead(result);
  // Retain the picker through a transient failure. Treat the projection
  // as incomplete so it cannot authorize a save before a fresh read.
  const links = failed ? undefined : stale && result.data ? { ...result.data, incomplete: true } : result.data;
  return {
    identity: JSON.stringify([prefix, board, issue, archiveRev]),
    links,
    loading: result.isPending, failed: failed || links?.incomplete, retry: () => void result.refetch(),
  };
}

export function useBacklinks(db: string, ticket: string) {
  const { prefix, api, ready } = useIssues();
  const result = useInfiniteQuery({
    queryKey: [...prefix, db, "backlinks", ticket],
    queryFn: ({ pageParam, signal }) => api.backlinks(db, ticket, pageParam, signal),
    enabled: ready, retry: false, refetchOnWindowFocus: true,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
  });
  const pages = result.isError ? [] : result.data?.pages ?? [];
  const incomplete = result.isError || pages.some((page) => page.incomplete);
  return {
    items: pages.flatMap((page) => page.items), incomplete, loading: result.isPending, more: result.hasNextPage,
    paging: result.isFetchingNextPage, next: () => void result.fetchNextPage({ cancelRefetch: false }),
    retry: () => void result.refetch(),
  };
}
