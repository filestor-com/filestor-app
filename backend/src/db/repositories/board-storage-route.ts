// Routes a read of one board's data to its file (S1k-2,
// docs/design/board-storage-sqlite-r2.md section 15.7; S1l-3a): the latest
// committed database through BoardStore.read. An unknown board, or one not
// in a root, reads as an empty board, so every read answers as it would for
// a board with no data.
import type { BoardDatabase, BoardStore } from "../../services/board-store-ports";
import type { BoardLocator } from "../../services/board-persistence";

export type BoardScope = { organizationId: string; boardId: string };

export class BoardStorageRoute {
  constructor(private readonly locator: BoardLocator, private readonly store: Pick<BoardStore, "read" | "readEmpty">) {}

  async read<T>(target: BoardScope, read: (db: BoardDatabase, scope: BoardScope) => Promise<T>): Promise<T> {
    const scope = { organizationId: target.organizationId, boardId: target.boardId };
    const location = await this.locator.locate(scope.organizationId, scope.boardId);
    if (!location) return this.store.readEmpty(scope.boardId, (db) => read(db, scope));
    return this.store.read(location, (db) => read(db, scope));
  }
}
