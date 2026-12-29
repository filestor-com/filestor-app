// Asset record reads from a board's file (S1k-3b,
// docs/design/board-storage-sqlite-r2.md section 15.7; S1l-3a): a board's
// image records are in its file, with their bookkeeping in Postgres.
import type { BoardAssetRecord } from "../../services/board-asset-ports";
import type { BoardStorageRoute } from "./board-storage-route";
import type { BoardAssetBookkeeping } from "../../services/board-asset-ports";
import { SqliteBoardAssetRepository } from "./board-sqlite/asset.repository";

export class StorageRoutedAssetReads {
  constructor(private readonly deps: { route: BoardStorageRoute; bookkeeping: BoardAssetBookkeeping }) {}

  /** The asset when it belongs to this board. */
  async findAsset(organizationId: string, boardId: string, assetId: string): Promise<BoardAssetRecord | null> {
    const asset = await this.deps.route.read({ organizationId, boardId },
      (db, scope) => new SqliteBoardAssetRepository(db, scope, this.deps.bookkeeping).findAsset(organizationId, assetId));
    return asset && asset.boardId === boardId ? asset : null;
  }
}
