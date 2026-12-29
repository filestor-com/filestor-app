"use client";

import { useBoardDirectory, useBoardRootOptions, type BoardDirectoryModel } from "@/components/board/use-board-directory";
import { boardHref } from "@/lib/board/location";

export interface BoardSectionItem {
  readonly id: string;
  readonly name: string;
  readonly href: string;
}

/** A connected storage that can hold boards, with its readable boards. */
export interface BoardSectionStorage {
  readonly id: string;
  readonly name: string;
  /** Its provider, for the type badge (sidebar-navigation-refresh.md). */
  readonly provider: string;
  readonly items: readonly BoardSectionItem[];
}

export interface BoardSectionModel {
  readonly status: BoardDirectoryModel["status"];
  /** Each R2 storage by name, as Notes and Files list them (every board
   *  lives in one, S1l-2); a storage with no boards is still listed. */
  readonly storages: readonly BoardSectionStorage[];
  /** Readable boards whose storage the member's storage list doesn't name
   *  (or every board while that list can't be read). */
  readonly ungrouped: readonly BoardSectionItem[];
  retry(): void;
}

/**
 * The sidebar's Board section (docs/design/board-native-ui.md § Navigation):
 * the readable boards from the directory's shared query, grouped under the
 * connected storage that holds each. It never lists a board the member
 * cannot read, and shows no counts. A failure to read the storages only
 * loses the grouping.
 */
export function useBoardSection(): BoardSectionModel {
  const directory = useBoardDirectory();
  const rootOptions = useBoardRootOptions();
  const boards = directory.boards.map((board) => ({ rootId: board.rootId, item: { id: board.id, name: board.name, href: boardHref(board.id) } }));
  const storages = rootOptions.status === "ready"
    ? rootOptions.roots.map((root) => ({ id: root.id, name: root.name, provider: root.provider, items: boards.filter((b) => b.rootId === root.id).map((b) => b.item) }))
    : [];
  const named = new Set(storages.map((storage) => storage.id));
  return {
    // Wait for the storages while they load, so the rows don't jump.
    status: directory.status === "ready" && rootOptions.status === "loading" ? "loading" : directory.status,
    storages,
    ungrouped: boards.filter((b) => !named.has(b.rootId)).map((b) => b.item),
    retry: directory.retry,
  };
}
