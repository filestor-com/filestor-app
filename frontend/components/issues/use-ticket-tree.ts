"use client";

import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { Ticket, TicketLayout, TicketListItem, TicketPage, TicketQuery, TicketType } from "@filestor/shared/issues";
import { ApiError } from "@/lib/api-error";
import { useIssueCommand, useIssues } from "./use-issues";

interface Branches {
  collapsed: boolean;
  exceptions: string[];
}
const expanded: Branches = { collapsed: false, exceptions: [] };

interface Location {
  id: string;
  scroll: number;
}
type Filters = Pick<TicketQuery, "archived" | "closed" | "assignee" | "search" | "stateIds">;
export type TicketTreeModel = ReturnType<typeof useTicketTree>;
interface View {
  sort: NonNullable<TicketQuery["sort"]>;
  flat: boolean;
  filters: Filters;
  temporary: Branches;
  restore?: Location;
}

function readBranches(key: string): Branches {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof saved?.collapsed === "boolean" && Array.isArray(saved.exceptions)
      && saved.exceptions.every((id: unknown) => typeof id === "string")) return saved;
  } catch { /* Preference storage is optional. */ }
  return expanded;
}

export function ticketRows(pages: TicketPage[], flat: boolean, branches: Branches) {
  const items = new Map<string, TicketListItem>();
  for (const page of pages) for (const row of page.items) {
    if (!row.context || !items.has(row.id)) items.set(row.id, row);
  }
  const exceptions = new Set(branches.exceptions);
  const hidden = new Set<string>();
  return [...items.values()].flatMap((row) => {
    const open = !flat && row.hasChildren && branches.collapsed === exceptions.has(row.id);
    const hide = !flat && !!row.parentId && hidden.has(row.parentId);
    if (!open || hide) hidden.add(row.id);
    return hide ? [] : [{ ...row, open, toggle: !flat && row.hasChildren, indent: flat ? 0 : row.depth,
      closed: row.progress.done + row.progress.canceled, unavailable: !!row.assigneeMemberId && !row.assigneeEffective }];
  });
}

export function useTicketTree(db: string, layout: TicketLayout, parent?: Ticket) {
  const { api, prefix, ready } = useIssues();
  const client = useQueryClient();
  const identity = prefix[1];
  const base = ["ticket-view", identity, db];
  const location = [...base, parent?.id ?? null];
  const storageKey = JSON.stringify(["ticket-tree", identity.userId, identity.organizationId, db]);
  const [saved, setSaved] = useState(expanded);
  useEffect(() => { setSaved(readBranches(storageKey)); }, [storageKey]);
  const [view, setView] = useState<View>(() => client.getQueryData<View>(location) ?? {
    flat: false, sort: "key", filters: { stateIds: parent ? [] : layout.defaultStateIds }, temporary: expanded,
  });
  function change(patch: Partial<View>) {
    const next = { ...view, ...patch };
    setView(next);
    client.setQueryData(location, next);
  }
  const stateIds = view.filters.stateIds?.filter((id) => layout.states.some((state) => state.id === id));
  const filters = { ...view.filters, stateIds: stateIds?.length ? stateIds : undefined };
  function filter(patch: Filters) {
    change({ filters: { ...filters, ...patch }, temporary: expanded });
  }
  function toggleState(id: string) {
    const selected = new Set(stateIds);
    if (!selected.delete(id)) selected.add(id);
    filter({ stateIds: layout.states.map(state => state.id).filter(value => selected.has(value)) });
  }
  const chips = layout.states.filter(state => stateIds?.includes(state.id)).map(state => ({
    key: "state-" + state.id, label: state.name, remove: () => toggleState(state.id),
  }));
  if (filters.assignee) chips.push({
    key: "assignee", label: filters.assignee === "me" ? "Assigned to me" : "Unassigned",
    remove: () => filter({ assignee: undefined }),
  });
  if (filters.closed) chips.push({ key: "closed", label: "Closed", remove: () => filter({ closed: false }) });
  if (filters.archived) chips.push({ key: "archived", label: "Show archived", remove: () => filter({ archived: false }) });
  const menuCount = chips.length;
  if (filters.search?.trim()) chips.push({
    key: "search", label: "Search · " + filters.search.trim(), remove: () => filter({ search: "" }),
  });
  const filtered = chips.length > 0;
  const temporary = filtered || !!parent;
  const branches = temporary ? view.temporary : saved;
  function remember(value: Branches) {
    setSaved(value);
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* Keep in memory. */ }
  }
  function fold(value: Branches) {
    if (temporary) change({ temporary: value });
    else remember(value);
  }
  const query: TicketQuery = { ...filters, sort: view.sort, boardCounts: true, mode: view.flat ? "flat" : "tree", parentId: parent?.id };
  const result = useInfiniteQuery({
    queryKey: [...prefix, db, "tickets", query],
    queryFn: ({ pageParam, signal }) => api.tickets(db, { ...query, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    enabled: ready, retry: false,
  });
  const rows = useMemo(() => ticketRows(result.data?.pages ?? [], view.flat, branches), [result.data, view.flat, branches]);
  const accessLost = result.error instanceof ApiError && [401, 403, 404].includes(result.error.status);
  const failed = result.isError && (!result.isFetchNextPageError || accessLost);
  const [created, setCreated] = useState<Ticket | null>(null);
  const create = useIssueCommand((input: { title: string; type: TicketType }, key) =>
    api.createTicket(db, { ...input, parentId: parent?.id }, key), (ticket) => {
    setCreated(ticket);
    if (!parent) return;
    // The database view may have collapsed the entire path before opening this ticket.
    const list = [...base, null];
    const databaseView = client.getQueryData<View>(list);
    const ancestors = new Set(ticket.ancestors.map((ancestor) => ancestor.id));
    function reveal(value: Branches) {
      return { ...value, exceptions: value.collapsed ? [...new Set([...value.exceptions, ...ancestors])]
        : value.exceptions.filter((id) => !ancestors.has(id)) };
    }
    if (databaseView) client.setQueryData(list, { ...databaseView, temporary: reveal(databaseView.temporary) });
    if (!databaseView || !Object.values(databaseView.filters).some((v) => Array.isArray(v) ? v.length : !!v)) {
      remember(reveal(saved));
    }
  });
  return {
    countsIncomplete: !failed && rows.some(row => row.boardIssueCount === null),
    rows: failed ? [] : rows, matches: failed ? undefined : result.data?.pages[0]?.matches, failed,
    loading: result.isPending, more: result.hasNextPage, paging: result.isFetchingNextPage,
    pageError: result.isFetchNextPageError, loadMore: () => void result.fetchNextPage({ cancelRefetch: false }),
    retry: () => void result.refetch(), flat: view.flat, filters, filtered,
    setFlat: (flat: boolean) => change({ flat }),
    sort: view.sort, setSort: (sort: View["sort"]) => change({ sort }),
    filter, toggleState, chips, menuCount,
    clear: () => change({ filters: {}, temporary: expanded }),
    all: (collapsed: boolean) => fold({ collapsed, exceptions: [] }),
    toggle: (id: string) => {
      const ids = new Set(branches.exceptions);
      if (!ids.delete(id)) ids.add(id);
      fold({ ...branches, exceptions: [...ids] });
    },
    create, created, restore: view.restore,
    // Write the return target for the next mount only. Applying it to the
    // current page would consume it before navigation finishes.
    mark: (restore?: Location) => restore ? client.setQueryData(location, { ...view, restore }) : change({ restore }),
  };
}
