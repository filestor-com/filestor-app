"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api-error";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIssueActions, useWorkspaceIdentity } from "@/lib/hooks";
import { useBoardRootOptions } from "@/components/board/use-board-directory";
import { useIdempotentCommand } from "@/components/board/use-idempotent-command";
import type { DirectoryEntry } from "@/components/explorer/use-linked-directory";
import type { IssueDatabase } from "@filestor/shared/issues";
import { issueHref } from "./location";

export function useIssues() {
  const identity = useWorkspaceIdentity();
  return { api: useIssueActions(), role: identity.role, prefix: ["issues", identity] as const, ready: !!identity.userId && !!identity.role };
}

export function useIssueCommand<I, R>(run: (input: I, key: string) => Promise<R>, saved: (value: R) => void) {
  const client = useQueryClient();
  const { prefix } = useIssues();
  function refresh() {
    void client.invalidateQueries({ queryKey: prefix });
  }
  return useIdempotentCommand(run, (value) => {
    refresh();
    saved(value);
  }, { onFailure: refresh });
}

export function useReadableDatabases(archived: boolean) {
  const { api, prefix, ready } = useIssues();
  const query = useQuery({
    queryKey: [...prefix, "directory", archived],
    queryFn: ({ signal }) => api.directory(archived, signal),
    enabled: ready, retry: false,
  });
  return {
    items: query.isError ? [] : query.data?.items.slice().sort((a, b) => a.name.localeCompare(b.name)) ?? [],
    failed: query.isError, loading: query.isPending, retry: () => void query.refetch(),
    canCreate: !query.isError && query.data?.canCreate,
  };
}

export function useIssueDirectory(archived: boolean, rootId: string | null, created: (database: IssueDatabase) => void) {
  const { api, role } = useIssues();
  const directory = useReadableDatabases(archived);
  const storage = useBoardRootOptions();
  const selected = storage.roots.find((root) => root.id === rootId);
  const unavailable = rootId !== null && storage.status === "ready" && !selected;
  const items = rootId === null ? directory.items : directory.items.filter((item) => item.rootId === rootId);
  return {
    ...directory,
    items,
    role,
    entries: selected ? items.map((item): DirectoryEntry => ({
      name: item.name,
      type: "Issue database",
      href: issueHref(item.id),
      key: item.key,
      modified: Date.parse(item.updatedAt),
      access: item.readMode === "restricted" ? "Restricted" : "Open",
      archived: !!item.archivedAt,
    })) : [],
    storage,
    selected,
    unavailable,
    needsStorage: directory.canCreate && storage.status === "ready" && !storage.roots.length,
    canCreate: directory.canCreate && storage.status === "ready" && storage.roots.length > 0 && !unavailable,
    create: useIssueCommand(api.create, created),
  };
}

// Keep mounted draft editors through recoverable background errors. Once a
// read is denied, even a subsequent offline retry must not reveal old data.
export function useDraftRead(query: { isSuccess: boolean; isError: boolean; error: Error | null; data: unknown }) {
  const [loaded, setLoaded] = useState(false);
  const transient = query.isError && (!(query.error instanceof ApiError) ||
    query.error.status >= 500 || [408, 429].includes(query.error.status));
  if (!transient && loaded !== query.isSuccess) setLoaded(query.isSuccess);
  const stale = transient && loaded && query.data !== undefined;
  return { stale, failed: query.isError && !stale };
}

export function useDatabase(db: string, keepEditors = false) {
  const { api, prefix, ready } = useIssues();
  const detail = useQuery({
    queryKey: [...prefix, db, "detail"],
    queryFn: ({ signal }) => api.get(db, signal), retry: false, enabled: ready,
  });
  const layout = useQuery({
    queryKey: [...prefix, db, "layout"],
    queryFn: ({ signal }) => api.layout(db, signal), retry: false, enabled: ready,
  });
  const info = useDraftRead(detail);
  const states = useDraftRead(layout);
  const failed = keepEditors ? info.failed || states.failed : detail.isError || layout.isError;
  return {
    stale: keepEditors && (info.stale || states.stale),
    database: failed ? undefined : detail.data, layout: failed ? undefined : layout.data,
    writable: !failed && !!detail.data?.capabilities.write && !detail.data.archivedAt,
    failed, retry: () => { void detail.refetch(); void layout.refetch(); },
  };
}
