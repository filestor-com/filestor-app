"use client";

import { useQuery } from "@tanstack/react-query";
import { useFileActions, useRoots, useWorkspaceIdentity } from "@/lib/hooks";
import { explorerHref, parentInRoot, rootOwnsPath } from "@/lib/explorer-location";
import { notesHref } from "@/lib/notes/location";
import { isNoteFileName } from "@/lib/search-results";
import { ApiError } from "@/lib/api-error";

function references(text: string) {
  const links = new Map<string, { root: string; path: string; note: boolean }>();
  for (const part of text.matchAll(/(?:^|[\s(])((?:https?:\/\/|\/(?:notes|explorer)\?)\S+)/g)) {
    try {
      const markdown = part[0].startsWith("(") && text[part.index - 1] === "]";
      const raw = markdown && part[1].endsWith(")") ? part[1].slice(0, -1) : part[1];
      if (!/^(?:https?:\/\/|\/)/.test(raw)) continue;
      const url = new URL(raw, window.location.origin);
      if (url.origin !== window.location.origin || !["/notes", "/explorer"].includes(url.pathname)) continue;
      const root = url.searchParams.get("root");
      const path = url.searchParams.get("path");
      if (root && path) links.set(JSON.stringify([url.pathname, root, path]), { root, path, note: url.pathname === "/notes" });
    } catch { /* Unrecognized links remain plain description text. */ }
  }
  return [...links.values()];
}

export function useTicketResources(text: string) {
  const identity = useWorkspaceIdentity();
  const files = useFileActions();
  const roots = useRoots();
  const links = references(text);
  const result = useQuery({
    queryKey: ["issue-resources", identity, links, roots.dataUpdatedAt],
    enabled: !!roots.data && !roots.isError && !!links.length,
    queryFn: async ({ signal }) => {
      const items = [];
      for (const { root, path, note } of links) {
        if (signal.aborted) throw signal.reason;
        const storage = roots.data?.find((entry) => entry.id === root);
        if (!storage || !rootOwnsPath(storage, path)) continue;
        try {
          const file = await files.info(path, { signal });
          if (note && (file.type !== "file" || !isNoteFileName(file.name))) continue;
          if (!note && file.type !== "directory" && file.type !== "file") continue;
          const folder = file.type === "file" ? parentInRoot(storage, path) ?? storage.path : path;
          items.push({ name: file.name, note, href: note ? notesHref(root, { path }) : explorerHref(root, folder) });
        } catch (error) {
          if (!(error instanceof ApiError && [403, 404].includes(error.status))) throw error;
        }
      }
      return items;
    },
    retry: false, refetchOnWindowFocus: true,
  });
  return {
    items: result.isError || roots.isError ? [] : result.data ?? [],
    failed: !!links.length && (roots.isError || result.isError),
    loading: !!links.length && result.isPending,
    retry: () => roots.isError ? void roots.refetch() : void result.refetch(),
  };
}
