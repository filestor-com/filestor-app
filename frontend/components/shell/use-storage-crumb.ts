"use client";

import { useBoardRootOptions } from "@/components/board/use-board-directory";
import { issueDirectoryHref } from "@/components/issues/location";
import { BOARD_DIRECTORY_PATH, boardDirectoryHref } from "@/lib/board/location";

/** A readable board or database can outlive access to its storage. */
export function useStorageCrumb(section: "board" | "issues", owner: { rootId: string; archivedAt: string | null } | null | undefined) {
  const { roots } = useBoardRootOptions();
  const storage = roots.find((root) => root.id === owner?.rootId);
  if (!storage) {
    return section === "board" ? { name: "Boards", href: BOARD_DIRECTORY_PATH } : { name: "Issues", href: "/issues" };
  }
  const archived = !!owner?.archivedAt;
  return {
    name: storage.name,
    href: section === "board" ? boardDirectoryHref(storage.id, archived) : issueDirectoryHref(storage.id, archived),
  };
}
