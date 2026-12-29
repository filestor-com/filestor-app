// Idempotency receipts in one board's SQLite database (S1f-3,
// docs/design/board-storage-sqlite-r2.md sections 5 and 15.3). Implements
// BoardReceiptRepository inside the BoardStore transaction for the board:
// - a key is unique per board (D7): the file holds one board;
// - a receipt commits with its change, so after an upload whose outcome is
//   unknown, a retry reads the file: a receipt means the change landed and
//   replays, no receipt means it runs;
// - member lookups are Postgres facts; there is no actor lock, because the
//   file has no foreign keys to users or members (section 15.3);
// - every receipt is signed (section 5.1): a forged receipt could otherwise
//   fake a replay, so one whose signature fails is refused as tampered.
import type { Database } from "bun:sqlite";
import type { BoardDatabase, BoardRecordSigner } from "../../../services/board-store-ports";
import { BoardFileTamperedError } from "./outbox.repository";
import type {
  BoardReceiptAcquire, BoardReceiptKey, BoardReceiptRepository, BoardReceiptResult,
} from "../../../services/board-ports";

/** Postgres facts the board file cannot answer. */
export interface BoardReceiptFacts {
  findMemberRole(organizationId: string, userId: string): Promise<string | null>;
  findMemberId(organizationId: string, userId: string): Promise<string | null>;
}

/** At most this many expired receipts are pruned per acquire. */
const PRUNE_BATCH = 100;

export class SqliteBoardReceiptRepository implements BoardReceiptRepository {
  private readonly db: Database;

  constructor(
    db: BoardDatabase,
    private readonly scope: { organizationId: string; boardId: string },
    private readonly facts: BoardReceiptFacts,
    private readonly signer: BoardRecordSigner,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = db as unknown as Database;
  }

  private check(key: BoardReceiptKey): void {
    if (key.organizationId !== this.scope.organizationId) throw new Error("Board database opened for another workspace");
  }

  findMemberRole(organizationId: string, userId: string): Promise<string | null> {
    return this.facts.findMemberRole(organizationId, userId);
  }

  findMemberId(organizationId: string, userId: string): Promise<string | null> {
    return this.facts.findMemberId(organizationId, userId);
  }

  /** No foreign keys to users in the board file: nothing to lock. */
  async lockActor(_userId: string): Promise<void> {}

  private parts(key: BoardReceiptKey, inputHash: string, resultRef: string, expiresAt: string): string[] {
    return ["receipt", this.scope.organizationId, this.scope.boardId, key.actorMemberId, key.operation, key.requestKey, inputHash, resultRef, expiresAt];
  }

  /** The receipt for a key, verified: a forged or edited one throws. */
  private find(key: BoardReceiptKey): { input_hash: string; result_ref: string; expires_at: string } | null {
    const row = (this.db.query("SELECT input_hash, result_ref, expires_at, signature FROM board_request WHERE actor_member_id = ? AND operation = ? AND request_key = ?")
      .get(key.actorMemberId, key.operation, key.requestKey) as { input_hash: string; result_ref: string; expires_at: string; signature: string | null } | null) ?? null;
    if (row && (row.signature === null || !this.signer.verify(this.parts(key, row.input_hash, row.result_ref, row.expires_at), row.signature))) {
      throw new BoardFileTamperedError(`receipt ${key.operation}`);
    }
    return row;
  }

  async peek(key: BoardReceiptKey): Promise<{ inputHash: string; result: BoardReceiptResult; expired: boolean } | null> {
    this.check(key);
    const row = this.find(key);
    if (!row) return null;
    return { inputHash: row.input_hash, result: JSON.parse(row.result_ref) as BoardReceiptResult, expired: row.expires_at < this.now().toISOString() };
  }

  async acquire(key: BoardReceiptKey, inputHash: string, expiresAt: Date): Promise<BoardReceiptAcquire> {
    this.check(key);
    const now = this.now().toISOString();
    // Bounded pruning through the expiry index.
    this.db.run(`DELETE FROM board_request WHERE rowid IN (
      SELECT rowid FROM board_request WHERE expires_at < ? ORDER BY expires_at LIMIT ${PRUNE_BATCH})`, [now]);
    const existing = this.find(key);
    const expires = expiresAt.toISOString();
    const signature = this.signer.sign(this.parts(key, inputHash, "{}", expires));
    if (!existing) {
      this.db.run("INSERT INTO board_request (actor_member_id, operation, request_key, input_hash, result_ref, expires_at, signature) VALUES (?, ?, ?, ?, '{}', ?, ?)",
        [key.actorMemberId, key.operation, key.requestKey, inputHash, expires, signature]);
      return { kind: "new" };
    }
    if (existing.expires_at < now) {
      // An expired receipt no longer protects anything: take the key over.
      this.db.run("UPDATE board_request SET input_hash = ?, result_ref = '{}', expires_at = ?, signature = ? WHERE actor_member_id = ? AND operation = ? AND request_key = ?",
        [inputHash, expires, signature, key.actorMemberId, key.operation, key.requestKey]);
      return { kind: "new" };
    }
    return existing.input_hash === inputHash
      ? { kind: "replay", result: JSON.parse(existing.result_ref) as BoardReceiptResult }
      : { kind: "key_reused" };
  }

  async complete(key: BoardReceiptKey, result: BoardReceiptResult): Promise<void> {
    this.check(key);
    const existing = this.find(key);
    if (!existing) return;
    const resultRef = JSON.stringify(result);
    this.db.run("UPDATE board_request SET result_ref = ?, signature = ? WHERE actor_member_id = ? AND operation = ? AND request_key = ?",
      [resultRef, this.signer.sign(this.parts(key, existing.input_hash, resultRef, existing.expires_at)), key.actorMemberId, key.operation, key.requestKey]);
  }
}
