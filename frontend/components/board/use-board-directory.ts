"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Board, CreateBoardRequest } from "@filestor/shared/boards";
import { isAccessLost, isBillingLapsed, useBoardActions, useGroupActions, useRoots, useWorkspaceIdentity } from "@/lib/hooks";
import { boardHref } from "@/lib/board/location";
import type { DirectoryEntry } from "@/components/explorer/use-linked-directory";
import { boardQueryPrefix } from "./board-query-keys";
import { canCreateBoards } from "@/lib/permissions";
import { useIdempotentCommand, type IdempotentCommand } from "./use-idempotent-command";

/** One retry, except where retrying only delays the answer. */
export function retryBoardRead(failures: number, error: unknown): boolean {
  return !isAccessLost(error) && !isBillingLapsed(error) && failures < 1;
}

export type BoardLoadStatus = "loading" | "error" | "ready";

export interface BoardDirectoryModel {
  readonly status: BoardLoadStatus;
  readonly boards: readonly Board[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  loadMore(): void;
  retry(): void;
  /** Whether the Create board action is offered. */
  readonly canCreate: boolean;
  /** Whether the live workspace role is known yet (canCreate is final). */
  readonly roleKnown: boolean;
  readonly role: string | null;
}

/**
 * The readable boards (docs/design/board-native-ui.md § Navigation): one
 * shared query for the directory page and the sidebar's Board section.
 * Nothing is requested until the workspace role is resolved, and the server
 * returns only boards this member can read, so no hidden board or count is
 * ever shown.
 */
export function useBoardDirectory({ archived = false, rootId }: { archived?: boolean; rootId?: string } = {}): BoardDirectoryModel {
  const identity = useWorkspaceIdentity();
  const api = { boards: useBoardActions() };
  const query = useInfiniteQuery({
    // Under "directory", so a create or delete refreshes both views.
    queryKey: [...boardQueryPrefix(identity), "directory", archived ? "archived" : "active"],
    queryFn: ({ pageParam, signal }) => api.boards.list({ cursor: pageParam, archived }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: identity.userId !== null && identity.role !== null,
    retry: retryBoardRead,
    staleTime: 30_000,
  });
  // The archived listing includes active boards too: the archived view keeps only archived ones.
  const boards = useMemo(() => (query.data?.pages.flatMap((page) => page.items) ?? [])
    .filter((board) => (!rootId || board.rootId === rootId) && (!archived || board.archivedAt !== null)), [query.data, rootId, archived]);
  const { fetchNextPage, refetch, hasNextPage, isFetchingNextPage } = query;
  // Pages cover the whole workspace. The selected storage may first
  // appear on a later page. Stop on a failed read until the member retries.
  const paging = !!rootId && hasNextPage;
  const { isFetching, isError, isFetchNextPageError } = query;
  useEffect(() => {
    if (paging && !isFetching && !isError) void fetchNextPage();
  }, [paging, isFetching, isError, fetchNextPage, query.data?.pages.length]);
  const status: BoardLoadStatus = rootId && isError ? "error"
    : paging && !boards.length ? "loading"
    : query.data ? "ready" : query.isError ? "error" : "loading";
  return {
    status,
    boards: status === "error" ? [] : boards,
    hasMore: hasNextPage,
    loadingMore: isFetchingNextPage,
    loadMore: useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [fetchNextPage, hasNextPage, isFetchingNextPage]),
    retry: useCallback(() => {
      if (isFetchNextPageError) void fetchNextPage();
      else void refetch();
    }, [fetchNextPage, isFetchNextPageError, refetch]),
    canCreate: canCreateBoards(identity.role),
    roleKnown: identity.role !== null,
    role: identity.role,
  };
}

/** Only the directory page needs presentation metadata for explorer rows. */
export function useBoardEntries(boards: readonly Board[]) {
  return useMemo(() => boards.map((board): DirectoryEntry => ({
    name: board.name,
    href: boardHref(board.id),
    type: "Board",
    key: board.key,
    access: board.readMode === "restricted" ? "Restricted" : "Open",
    archived: !!board.archivedAt,
    modified: Date.parse(board.updatedAt),
  })), [boards]);
}

export interface BoardGroupOption {
  readonly id: string;
  readonly name: string;
}

/** The workspace's groups, for granting a restricted board. Managers only,
 *  and only while the Create board dialog asks for them. */
export function useBoardGroupOptions(enabled: boolean) {
  const identity = useWorkspaceIdentity();
  const api = { groups: useGroupActions() };
  const query = useQuery({
    queryKey: [...boardQueryPrefix(identity), "groups"],
    queryFn: async (): Promise<BoardGroupOption[]> => (await api.groups.list()).map((group) => ({ id: group.id, name: group.name })),
    enabled: enabled && canCreateBoards(identity.role),
    retry: retryBoardRead,
  });
  const status: BoardLoadStatus = query.data ? "ready" : query.isError ? "error" : "loading";
  return { status, groups: query.data ?? [], retry: () => { void query.refetch(); } };
}

/** A root a new board can be stored in (S1k-6d). */
export interface BoardRootOption {
  readMode?: "open" | "restricted";
  id: string;
  name: string;
  /** The storage provider (always `r2` today: boards live in R2). */
  provider: string;
}

/** The workspace's roots that can hold a board: `r2` only, until S1-G1
 *  passes on AWS S3 (docs/design/board-storage-sqlite-r2.md section 8);
 *  agent roots never can. */
export function useBoardRootOptions(): { status: BoardLoadStatus; roots: BoardRootOption[]; retry: () => void } {
  const query = useRoots();
  const { data } = query;
  const roots = useMemo(() => (data ?? [])
    .filter((root) => root.provider === "r2")
    .map((root) => ({ id: root.id, name: root.name, provider: root.provider, readMode: root.readMode }))
    .sort((a, b) => a.name.localeCompare(b.name)), [data]);
  const status: BoardLoadStatus = data ? "ready" : query.isError ? "error" : "loading";
  return { status, roots, retry: () => { void query.refetch(); } };
}

/** Resolve the storage against the current member's Board-capable roots. */
export function useBoardStorage(rootId: string) {
  const { roots, status, retry } = useBoardRootOptions();
  const storage = roots.find((root) => root.id === rootId);
  return { storage, status, retry };
}

/** Creates a board with one request key per submission; on success the
 *  directory is refreshed and `onCreated` receives the new board. */
export function useCreateBoard(onCreated: (board: Board) => void): IdempotentCommand<CreateBoardRequest> {
  const identity = useWorkspaceIdentity();
  const api = { boards: useBoardActions() };
  const client = useQueryClient();
  return useIdempotentCommand(
    (input: CreateBoardRequest, key: string) => api.boards.create(input, key),
    (board) => {
      void client.invalidateQueries({ queryKey: [...boardQueryPrefix(identity), "directory"] });
      onCreated(board);
    },
  );
}
