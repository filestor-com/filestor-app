// Board's adapter for the shared SQLite snapshot protocol.
import { BoardError } from "./board-errors";
import type { BoardDatabase, BoardLocation, BoardObjectTransport, BoardStore } from "./board-store-ports";
import {
  assertBoardInvariants,
  initializeBoardDatabase,
  migrateBoardDatabase,
  verifyBoardDatabase,
} from "./board-database-schema";
import { R2SnapshotStore } from "./r2-snapshot-store";

/** The object key of a board's database, relative to its root. */
export function boardDatabaseKey(boardId: string): string {
  return `.filestor/boards/${boardId}/board.sqlite.gz`;
}

export class R2BoardStore extends R2SnapshotStore<BoardLocation, BoardDatabase> implements BoardStore {
  constructor(transport: BoardObjectTransport, cacheDir: string) {
    super({
      id: (location) => location.boardId,
      get: ({ root, boardId }, etag) => transport.getBoardObject(root, boardDatabaseKey(boardId), etag),
      put: ({ root, boardId }, body, condition) => transport.putBoardObject(root, boardDatabaseKey(boardId), body, condition),
      delete: ({ root, boardId }) => transport.deleteBoardObject(root, boardDatabaseKey(boardId)),
      error: (code) => new BoardError(`BOARD_${code}`),
    }, {
      initialize: initializeBoardDatabase,
      migrate: migrateBoardDatabase,
      assertInvariants: assertBoardInvariants,
      verify: verifyBoardDatabase,
    }, cacheDir);
  }

  override readEmpty<T>(boardId: string, read: (db: BoardDatabase) => T | Promise<T>): Promise<T> {
    return super.readEmpty(boardId, read);
  }
}
