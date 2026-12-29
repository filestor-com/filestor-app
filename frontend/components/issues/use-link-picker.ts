"use client";

import { useState } from "react";
import { useInfiniteQuery, useQueries, useQueryClient } from "@tanstack/react-query";
import { TICKET_DELTA_LIMIT, type TicketLinks, type TicketReference, type TicketLinkDelta } from "@filestor/shared/issues";
import { boardKey } from "@/components/board/board-query-keys";
import { useIssueCommand, useIssues, useReadableDatabases } from "./use-issues";

const matches = (a: TicketReference, b: TicketReference) => a.databaseId === b.databaseId && a.ticketId === b.ticketId;
const has = (items: TicketReference[], row: TicketReference) => items.some((item) => matches(item, row));

export function useLinkPicker(board: string, current: TicketLinks, close: () => void) {
  const { api, prefix } = useIssues();
  const client = useQueryClient();
  const directory = useReadableDatabases(false);
  const [search, setSearch] = useState("");
  const [delta, setDelta] = useState<TicketLinkDelta>({ expectedRev: current.rev, add: [], remove: [] });
  const database = directory.items.find((item) => item.pairedBoardId === board);
  const db = database?.id;
  const result = useInfiniteQuery({
    queryKey: [...prefix, db, "picker", search],
    queryFn: ({ signal, pageParam }) => api.tickets(db!, { search, mode: "flat", cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    enabled: !!db, retry: false, refetchOnWindowFocus: true,
  });
  const save = useIssueCommand((input: TicketLinkDelta, key) => api.saveLinks(board, current.issueId, input, key), () => {
    void client.invalidateQueries({ queryKey: boardKey(prefix[1], board) });
    close();
  });
  const stale = current.rev !== delta.expectedRev;
  const pending = [...delta.add, ...delta.remove];
  const pairChanged = pending.some(ref => ref.databaseId !== db);
  const previews = useQueries({ queries: pending.map((ref) => ({
    queryKey: [...prefix, ref.databaseId, "ticket", ref.ticketId],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.ticket(ref.databaseId, ref.ticketId, signal),
    enabled: stale && ref.databaseId === db, retry: false, refetchOnWindowFocus: true,
  })) });
  const overLimit = delta.add.length > TICKET_DELTA_LIMIT || delta.remove.length > TICKET_DELTA_LIMIT;
  function toggle(row: TicketReference, checked: boolean) {
    const ref = { databaseId: row.databaseId, ticketId: row.ticketId };
    const add = delta.add.filter((item) => !matches(item, row));
    const remove = delta.remove.filter((item) => !matches(item, row));
    if (checked !== has(current.items, row)) (checked ? add : remove).push(ref);
    setDelta({ ...delta, add, remove });
  }
  const checked = (row: TicketReference) => has(delta.add, row) || (!has(delta.remove, row) && has(current.items, row));
  const items = db && !result.isError ? result.data?.pages.flatMap((page) => page.items.map((item) => ({
    databaseId: db, ticketId: item.id, key: item.key, title: item.title, stateName: item.stateName,
  }))) ?? [] : [];
  return {
    database, directory, search, setSearch, pairChanged,
    items, checked, toggle, stale, overLimit, delta, save,
    pending: pending.map((ref, index) => {
      const result = previews[index];
      const visible = db === ref.databaseId;
      const row = visible && !result.isError && !result.data?.archivedAt ? result.data : null;
      return { adding: index < delta.add.length, row, ref };
    }),
    canSave: !!db && !pairChanged && !current.incomplete && !save.busy && !stale && !overLimit && !!(delta.add.length || delta.remove.length),
    review: () => {
      setDelta({ expectedRev: current.rev, add: delta.add.filter((ref) => !has(current.items, ref)),
        remove: delta.remove.filter((ref) => has(current.items, ref)) });
      save.dismissError();
    },
    failed: result.isError, loading: result.isPending, paging: result.isFetchingNextPage,
    more: result.hasNextPage, next: () => void result.fetchNextPage({ cancelRefetch: false }), retry: () => void result.refetch(),
  };
}
