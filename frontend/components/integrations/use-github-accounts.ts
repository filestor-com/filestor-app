"use client";

import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { GitHubAccount } from "@filestor/shared/board-github";
import { canManageMembers } from "@/lib/permissions";
import { useGitHubActions, useWorkspaceIdentity } from "@/lib/hooks";
import { githubAccountsKey } from "./github-query-keys";
import { retryGitHubRead, type GitHubLoadStatus } from "./use-github-repositories";

export interface GitHubAccountsModel {
  readonly status: GitHubLoadStatus;
  /** False while this deployment has no GitHub App configured. */
  readonly enabled: boolean;
  /** Workspace admins and owners manage accounts. */
  readonly canManage: boolean;
  /** Loaded accounts matching the search. */
  readonly accounts: readonly GitHubAccount[];
  readonly loadedCount: number;
  readonly search: string;
  setSearch(value: string): void;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  loadMore(): void;
  retry(): void;
}

/** Settings → Integrations → GitHub's account list (docs/design/board-github.md
 *  § Postgrip UI acceptance), 50 at a time by login. */
export function useGitHubAccounts(enabled = true): GitHubAccountsModel {
  const identity = useWorkspaceIdentity();
  const github = useGitHubActions();
  const canManage = canManageMembers(identity.role);
  const [search, setSearch] = useState("");
  const query = useInfiniteQuery({
    queryKey: githubAccountsKey(identity),
    queryFn: ({ pageParam, signal }) => github.accounts(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && identity.userId !== null && canManage,
    retry: retryGitHubRead,
  });
  const loaded = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const needle = search.trim().toLowerCase();
  const accounts = useMemo(() => (needle ? loaded.filter((account) => account.login.toLowerCase().includes(needle)) : loaded), [loaded, needle]);
  const { fetchNextPage, hasNextPage, isFetchingNextPage, refetch } = query;
  return {
    status: query.data ? "ready" : query.isError ? "error" : "loading",
    enabled: query.data?.pages[0]?.enabled ?? false,
    canManage,
    accounts,
    loadedCount: loaded.length,
    search,
    setSearch,
    hasMore: hasNextPage,
    loadingMore: isFetchingNextPage,
    loadMore: useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [fetchNextPage, hasNextPage, isFetchingNextPage]),
    retry: useCallback(() => { void refetch(); }, [refetch]),
  };
}
