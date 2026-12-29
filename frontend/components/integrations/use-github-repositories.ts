"use client";

import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { GitHubRepository } from "@filestor/shared/board-github";
import { ApiError } from "@/lib/api-error";
import { useGitHubActions, useWorkspaceIdentity } from "@/lib/hooks";
import { githubRepositoriesKey } from "./github-query-keys";

export type GitHubLoadStatus = "loading" | "error" | "ready";

export interface GitHubRepositoriesModel {
  readonly status: GitHubLoadStatus;
  /** Why the last read failed, when it did: access is then unknown, not zero. */
  readonly errorCode: string | null;
  /** The loaded repositories matching the search. */
  readonly repositories: readonly GitHubRepository[];
  readonly loadedCount: number;
  readonly totalCount: number | null;
  readonly search: string;
  setSearch(value: string): void;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  loadMore(): void;
  /** Reads the list again from the first page. */
  refresh(): void;
  readonly refreshing: boolean;
}

/** A refused read is final; a network failure is tried once more. */
export function retryGitHubRead(failures: number, error: unknown): boolean {
  return !(error instanceof ApiError) && failures < 1;
}

/**
 * An installation's repository access (docs/design/board-github.md § G1
 * contract), a page of 100 at a time. Search filters what is loaded. A
 * failed read is an error state, never an empty list.
 */
export function useGitHubRepositories(accountId: string | null, enabled: boolean): GitHubRepositoriesModel {
  const identity = useWorkspaceIdentity();
  const github = useGitHubActions();
  const [search, setSearch] = useState("");
  const query = useInfiniteQuery({
    queryKey: githubRepositoriesKey(identity, accountId ?? ""),
    queryFn: ({ pageParam, signal }) => github.repositories(accountId!, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (page) => page.nextPage ?? undefined,
    enabled: enabled && accountId !== null && identity.userId !== null,
    retry: retryGitHubRead,
  });
  const loaded = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const needle = search.trim().toLowerCase();
  const repositories = useMemo(() => (needle ? loaded.filter((repo) => repo.fullName.toLowerCase().includes(needle)) : loaded), [loaded, needle]);
  const { fetchNextPage, hasNextPage, isFetchingNextPage, refetch } = query;
  return {
    status: query.isError ? "error" : query.data ? "ready" : "loading",
    errorCode: query.error instanceof ApiError ? query.error.code : query.error ? "NETWORK" : null,
    repositories,
    loadedCount: loaded.length,
    totalCount: query.data?.pages[0]?.totalCount ?? null,
    search,
    setSearch,
    hasMore: hasNextPage,
    loadingMore: isFetchingNextPage,
    loadMore: useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [fetchNextPage, hasNextPage, isFetchingNextPage]),
    refresh: useCallback(() => { void refetch(); }, [refetch]),
    refreshing: query.isRefetching,
  };
}
