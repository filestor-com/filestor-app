"use client";

import { useBoardRootOptions } from "@/components/board/use-board-directory";
import { useReadableDatabases } from "@/components/issues/use-issues";

/** Use the same eligible storage list as the creation form. A missing
 *  storage label must never hide an independently readable database. */
export function useIssuesSection() {
  const directory = useReadableDatabases(false);
  const storage = useBoardRootOptions();
  const storages = storage.roots.map((root) => ({
    ...root,
    items: directory.items.filter((database) => database.rootId === root.id),
  }));
  const known = new Set(storages.map((root) => root.id));
  return {
    storages,
    ungrouped: directory.items.filter((database) => !known.has(database.rootId)),
    failed: directory.failed,
    retry: directory.retry,
    storageFailed: storage.status === "error",
    retryStorage: storage.retry,
  };
}
