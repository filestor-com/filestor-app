// Image asset records over one board's SQLite database (S1h-1,
// docs/design/board-storage-sqlite-r2.md sections 7 and 15). Implements
// BoardAssetRepository for one board:
// - asset records (pending, ready, deleting, failed) live in the board file;
// - write intents, purge records and the workspace lock stay in Postgres as
//   cleanup bookkeeping, keyed by the unchanged generated object keys, so
//   those methods go to the Postgres adapter. A board write's callback must
//   not write Postgres (section 15.2: it may run again or roll back), so in
//   bucket mode the bookkeeping *writes* (insertWrite, settleWrite,
//   insertPurge, recordPass, addDeleted) reach Postgres through the outbox
//   after the upload (S1i, wired in S1k); called directly, as the cleanup
//   consumer does outside a board write, they go straight to Postgres;
// - D9: bucket boards have no image quotas, so usage reports the board's
//   stored bytes and no workspace total.
import type { Database } from "bun:sqlite";
import type { BoardDatabase } from "../../../services/board-store-ports";
import { BOARD_ASSET_KEY_PREFIX } from "@filestor/shared/boards";
import type {
  BoardAssetBookkeeping, BoardAssetRecord, BoardAssetRepository, BoardAssetUsage, BoardImageMediaType, NormalizedBoardImage,
} from "../../../services/board-asset-ports";

type Row = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The generated key for this board's asset, as boardAssetObjectKey builds
 *  it, from the trusted workspace and board; a malformed asset ID from the
 *  file is refused. (Repositories may only type-import from services.) */
function boardAssetObjectKey(organizationId: string, boardId: string, assetId: string): string {
  if (!UUID.test(assetId)) throw new Error("Invalid asset ID in the board file");
  return `${BOARD_ASSET_KEY_PREFIX}${organizationId}/${boardId}/${assetId.toLowerCase()}`;
}

/** The Postgres side: write intents, purges and the workspace lock. */

const ASSET = `issue_id, id, object_key, state, media_type, byte_size, sha256, generation, error_code, created_at`;

export class SqliteBoardAssetRepository implements BoardAssetRepository {
  private readonly db: Database;
  readonly lockOrganization: BoardAssetBookkeeping["lockOrganization"];
  readonly insertWrite: BoardAssetBookkeeping["insertWrite"];
  readonly lockWrite: BoardAssetBookkeeping["lockWrite"];
  readonly settleWrite: BoardAssetBookkeeping["settleWrite"];
  readonly latestWriteDeadline: BoardAssetBookkeeping["latestWriteDeadline"];
  readonly insertPurge: BoardAssetBookkeeping["insertPurge"];
  readonly findPurge: BoardAssetBookkeeping["findPurge"];
  readonly recordPass: BoardAssetBookkeeping["recordPass"];
  readonly addDeleted: BoardAssetBookkeeping["addDeleted"];

  constructor(
    db: BoardDatabase,
    private readonly scope: { organizationId: string; boardId: string },
    bookkeeping: BoardAssetBookkeeping,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = db as unknown as Database;
    this.lockOrganization = (org) => bookkeeping.lockOrganization(org);
    this.insertWrite = (write) => bookkeeping.insertWrite(write);
    this.lockWrite = (id) => bookkeeping.lockWrite(id);
    this.settleWrite = (id, state) => bookkeeping.settleWrite(id, state);
    this.latestWriteDeadline = (keys) => bookkeeping.latestWriteDeadline(keys);
    this.insertPurge = (purge) => bookkeeping.insertPurge(purge);
    this.findPurge = (id) => bookkeeping.findPurge(id);
    this.recordPass = (id, pass, deleted, at) => bookkeeping.recordPass(id, pass, deleted, at);
    this.addDeleted = (id, deleted) => bookkeeping.addDeleted(id, deleted);
  }

  private checkOrganization(organizationId: string): void {
    if (organizationId !== this.scope.organizationId) throw new Error("Board database opened for another workspace");
  }

  private check(organizationId: string, boardId: string): void {
    this.checkOrganization(organizationId);
    if (boardId !== this.scope.boardId) throw new Error("Board database opened for another board");
  }

  /** D9: no image quotas for bucket boards; the board's stored bytes are
   *  reported and the workspace total is not counted across files. */
  async usage(organizationId: string, boardId: string): Promise<BoardAssetUsage> {
    this.check(organizationId, boardId);
    const row = this.db.query("SELECT coalesce(sum(byte_size), 0) AS n FROM board_asset").get() as { n: bigint };
    return { board: Number(row.n), workspace: 0, quota: false };
  }

  async insertPending(asset: { organizationId: string; boardId: string; issueId: string; id: string; objectKey: string; reservedBytes: number; originalName: string | null; createdByMemberId: string | null }): Promise<void> {
    this.check(asset.organizationId, asset.boardId);
    const now = this.now().toISOString();
    if (asset.objectKey !== boardAssetObjectKey(this.scope.organizationId, this.scope.boardId, asset.id)) throw new Error("Asset key is not this board's");
    this.db.run(`INSERT INTO board_asset (id, issue_id, object_key, state, byte_size, original_name, created_by_member_id, created_at, updated_at)
      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      [asset.id, asset.issueId, asset.objectKey, asset.reservedBytes, asset.originalName, asset.createdByMemberId, now, now]);
  }

  private read(assetId: string): BoardAssetRecord | null {
    const r = this.db.query(`SELECT ${ASSET} FROM board_asset WHERE id = ?`).get(assetId) as Row | null;
    if (!r) return null;
    // The file is untrusted input (section 7): the object key is rebuilt from
    // the trusted workspace and board and the asset's ID, never read from the
    // row, so a forged key cannot reach another board's object (Codex review
    // on #682). A malformed asset ID is refused.
    return {
      organizationId: this.scope.organizationId, boardId: this.scope.boardId, issueId: r.issue_id as string, id: r.id as string,
      objectKey: boardAssetObjectKey(this.scope.organizationId, this.scope.boardId, r.id as string), state: r.state as BoardAssetRecord["state"], mediaType: (r.media_type as BoardImageMediaType | null) ?? null,
      byteSize: Number(r.byte_size), sha256: (r.sha256 as string | null) ?? null, generation: BigInt(r.generation as bigint),
      errorCode: (r.error_code as string | null) ?? null, createdAt: new Date(r.created_at as string),
    };
  }

  async findAsset(organizationId: string, assetId: string): Promise<BoardAssetRecord | null> {
    this.checkOrganization(organizationId);
    return this.read(assetId);
  }

  /** The board has one writer: reading the record is enough. */
  async lockAsset(organizationId: string, assetId: string): Promise<BoardAssetRecord | null> {
    this.checkOrganization(organizationId);
    return this.read(assetId);
  }

  async markReady(organizationId: string, assetId: string, image: Omit<NormalizedBoardImage, "bytes" | "width" | "height">): Promise<void> {
    this.checkOrganization(organizationId);
    this.db.run(`UPDATE board_asset SET state = 'ready', media_type = ?, byte_size = ?, sha256 = ?, normalization_version = ?,
      metadata_stripped = 1, error_code = NULL, updated_at = ? WHERE id = ?`,
      [image.mediaType, image.byteSize, image.sha256, image.normalizationVersion, this.now().toISOString(), assetId]);
  }

  async markFailed(organizationId: string, assetId: string, errorCode: string): Promise<void> {
    this.checkOrganization(organizationId);
    this.db.run("UPDATE board_asset SET state = 'failed', error_code = ?, updated_at = ? WHERE id = ?", [errorCode, this.now().toISOString(), assetId]);
  }

  async deleteAsset(organizationId: string, assetId: string): Promise<void> {
    this.checkOrganization(organizationId);
    this.db.run("DELETE FROM board_asset WHERE id = ?", [assetId]);
  }
}
