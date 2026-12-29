"use client";

import { useQuery } from "@tanstack/react-query";
import { BOARD_SEARCH_MAX, type Board } from "@filestor/shared/boards";
import { boardQueryPrefix } from "@/components/board/board-query-keys";
import { boardViewSearch, DEFAULT_BOARD_FILTERS } from "@/lib/board/filters";
import { boardHref, issueHref } from "@/lib/board/location";
import { ApiError } from "@/lib/api-error";
import { isAccessLost, useBoardActions, type SearchIdentity } from "@/lib/hooks";

export interface BoardMatch {
  type: "board" | "issue" | "more-issues";
  key: string;
  label: string;
  detail: string;
  href: string;
}

type BoardActions = ReturnType<typeof useBoardActions>;
const CONCURRENCY = 3;
const ISSUE_LIMIT = 5;

/** Project only the labels and links the palette needs. A board can become
 *  unreadable between listing it and searching it. In that case even its
 *  directory match must disappear. */
async function searchBoard(api: BoardActions, board: Board, term: string, signal: AbortSignal) {
  const matches: BoardMatch[] = [];
  const issues: BoardMatch[] = [];
  const needle = term.toLowerCase();
  if (board.name.toLowerCase().includes(needle) || board.key.toLowerCase().includes(needle)) {
    matches.push({ type: "board", key: `board:${board.id}`, label: board.name, detail: board.key, href: boardHref(board.id) });
  }

  const filters = { q: term, sort: "updated" as const };
  try {
    const page = await api.issues(board.id, { ...filters, limit: ISSUE_LIMIT }, signal);
    for (const issue of page.items) {
      issues.push({
        type: "issue", key: `issue:${board.id}:${issue.id}`, label: `${issue.key} · ${issue.title}`,
        detail: board.name, href: issueHref(board.id, issue.id),
      });
    }
    if (page.nextCursor) {
      const search = boardViewSearch({ ...DEFAULT_BOARD_FILTERS, ...filters }, new URLSearchParams());
      issues.push({
        type: "more-issues", key: `more:${board.id}`, label: `All matches in ${board.name}`,
        detail: term, href: boardHref(board.id, search),
      });
    }
    return { matches, issues, incomplete: false };
  } catch (error) {
    if (signal.aborted || (error instanceof ApiError && error.status === 401)) throw error;
    if (isAccessLost(error)) return { matches: [], issues: [], incomplete: false };
    return { matches, issues: [], incomplete: true };
  }
}

/** Search each active directory page with a bounded pool. Keep directory
 *  order regardless of which board responds first. */
async function searchDirectory(api: BoardActions, term: string, signal: AbortSignal) {
  const boards: BoardMatch[] = [];
  const issues: BoardMatch[] = [];
  let incomplete = false;
  let cursor: string | null = null;
  do {
    signal.throwIfAborted();
    const page = await api.list({ cursor, archived: false }, signal);
    const results: Awaited<ReturnType<typeof searchBoard>>[] = [];
    let next = 0;
    async function worker() {
      while (next < page.items.length) {
        signal.throwIfAborted();
        const index = next++;
        results[index] = await searchBoard(api, page.items[index], term, signal);
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, page.items.length) }, worker));
    } catch (error) {
      // A session failure stops the other workers from picking up more boards.
      next = page.items.length;
      throw error;
    }
    for (const result of results) {
      boards.push(...result.matches);
      issues.push(...result.issues);
      incomplete ||= result.incomplete;
    }
    cursor = page.nextCursor;
  } while (cursor);
  return { boards, issues, incomplete };
}

export function useBoardSearch(identity: SearchIdentity, term: string) {
  const api = useBoardActions();
  const tooLong = term.length > BOARD_SEARCH_MAX;
  const enabled = !!identity.userId && !!identity.role && !!term && !tooLong;
  const query = useQuery({
    queryKey: [...boardQueryPrefix(identity), "search", term],
    queryFn: ({ signal }) => searchDirectory(api, term, signal),
    enabled,
    retry: false,
    gcTime: 0,
  });
  const data = enabled && !query.isError ? query.data : undefined;
  return {
    data,
    pending: enabled && query.isFetching,
    incomplete: enabled && (query.isError || data?.incomplete === true),
    tooLong,
    retry: query.refetch,
  };
}
