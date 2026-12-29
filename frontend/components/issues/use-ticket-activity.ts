"use client";

import { useState } from "react";
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { TicketComment, TicketEventPage } from "@filestor/shared/issues";
import { useDraftRead, useIssueCommand, useIssues } from "./use-issues";

export function useActivity(db: string, ticket: string) {
  const { api, prefix, ready } = useIssues();
  const result = useInfiniteQuery({
    queryKey: [...prefix, db, "activity", ticket],
    queryFn: ({ signal, pageParam }) => api.events(db, ticket, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    retry: false, enabled: ready, refetchOnWindowFocus: true,
  });
  const { stale, failed } = useDraftRead(result);
  const [body, setBody] = useState("");
  const create = useIssueCommand((text: string, key) => api.comment(db, ticket, text, key), () => setBody(""));
  return {
    create, body, setBody, loading: result.isPending, failed, stale,
    events: failed ? [] : result.data?.pages.flatMap((page) => page.items) ?? [],
    more: result.hasNextPage, paging: result.isFetchingNextPage,
    next: () => void result.fetchNextPage({ cancelRefetch: false }), retry: () => void result.refetch(),
  };
}

export function useComment(db: string, ticket: string, comment: TicketComment) {
  const { api, prefix } = useIssues();
  const client = useQueryClient();
  const [draft, setDraft] = useState<{ rev: string; body: string } | null>(null);
  const change = useIssueCommand(({ rev, body }: { rev: string; body: string | null }, key) =>
    api.changeComment(db, ticket, comment.id, rev, body, key), () => {
    setDraft(null);
  });
  const remove = useIssueCommand((rev: string, key) => api.changeComment(db, ticket, comment.id, rev, null, key), () => {
    setDraft(null);
    // Purge the old text immediately, even if a follow-up read fails.
    client.setQueryData<InfiniteData<TicketEventPage>>([...prefix, db, "activity", ticket], (old) => old && ({
      ...old,
      pages: old.pages.map((page) => ({ ...page, items: page.items.map((event) => event.comment?.id === comment.id
        ? { ...event, comment: { ...event.comment, body: null, canEdit: false, canRedact: false } } : event) })),
    }));
  });
  return {
    draft, change, remove, busy: change.busy || remove.busy,
    edit: () => setDraft({ rev: comment.bodyRev, body: comment.body ?? "" }),
    update: (body: string) => setDraft({ rev: draft?.rev ?? comment.bodyRev, body }),
    conflict: !!draft && draft.rev !== comment.bodyRev,
    retain: () => { if (draft) setDraft({ ...draft, rev: comment.bodyRev }); change.dismissError(); },
    cancel: () => { setDraft(null); change.reset(); },
  };
}
