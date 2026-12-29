import type { Database } from "bun:sqlite";
import type { BoardReceiptAcquire, BoardReceiptKey, BoardReceiptRepository, BoardReceiptResult } from "../../../services/board-ports";
import type { BoardRecordSigner } from "../../../services/board-store-ports";
import { IssueFileTamperedError } from "./tampered";
import type { IssueDatabase } from "../../../services/issue-store-ports";

interface Receipt {
  member_id: string;
  operation: string;
  request_key: string;
  input_hash: string;
  result: string;
  expires_at: string;
  signature: string;
}

export class SqliteIssueReceipts implements BoardReceiptRepository {
  private readonly db: Database;

  constructor(
    handle: IssueDatabase,
    private readonly scope: { organizationId: string; databaseId: string },
    private readonly facts: Pick<BoardReceiptRepository, "findMemberRole" | "findMemberId">,
    private readonly signer: BoardRecordSigner,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = handle as unknown as Database;
  }

  findMemberRole(org: string, user: string) { return this.facts.findMemberRole(org, user); }
  findMemberId(org: string, user: string) { return this.facts.findMemberId(org, user); }
  // File writes have no Postgres user foreign keys. Resolve live facts on every attempt.
  async lockActor(_user: string) {}

  private parts(row: Omit<Receipt, "signature">) {
    return ["issue-receipt", this.scope.organizationId, this.scope.databaseId, row.member_id, row.operation,
      row.request_key, row.input_hash, row.result, row.expires_at];
  }

  private verify(row: Receipt) {
    if (!row.signature || !this.signer.verify(this.parts(row), row.signature)) {
      throw new IssueFileTamperedError();
    }
  }

  private find(key: BoardReceiptKey) {
    if (key.organizationId !== this.scope.organizationId) throw new IssueFileTamperedError();
    // Reads never migrate a snapshot. Only v1 predates signed records.
    const version = this.db.query("PRAGMA user_version").get() as { user_version: bigint };
    if (version.user_version === 1n) return null;
    const row = this.db.query("SELECT * FROM issue_receipt WHERE member_id = ? AND operation = ? AND request_key = ?")
      .get(key.actorMemberId, key.operation, key.requestKey) as Receipt | null;
    if (row) this.verify(row);
    return row;
  }

  async peek(key: BoardReceiptKey) {
    const row = this.find(key);
    return row ? {
      inputHash: row.input_hash, result: JSON.parse(row.result) as BoardReceiptResult, expired: row.expires_at < this.now().toISOString(),
    } : null;
  }

  async acquire(key: BoardReceiptKey, inputHash: string, expiresAt: Date): Promise<BoardReceiptAcquire> {
    const prior = await this.peek(key);
    if (prior && !prior.expired) return prior.inputHash === inputHash
      ? { kind: "replay", result: prior.result } : { kind: "key_reused" };
    const stale = this.db.query("SELECT * FROM issue_receipt WHERE expires_at < ? ORDER BY expires_at LIMIT 100")
      .all(this.now().toISOString()) as Receipt[];
    for (const row of stale) {
      this.verify(row);
      this.db.run("DELETE FROM issue_receipt WHERE member_id = ? AND operation = ? AND request_key = ?",
        [row.member_id, row.operation, row.request_key]);
    }
    this.save({ member_id: key.actorMemberId, operation: key.operation, request_key: key.requestKey,
      input_hash: inputHash, result: "{}", expires_at: expiresAt.toISOString() });
    return { kind: "new" };
  }

  async complete(key: BoardReceiptKey, result: BoardReceiptResult) {
    const row = this.find(key);
    if (!row) throw new IssueFileTamperedError();
    this.save({ ...row, result: JSON.stringify(result) });
  }

  private save(row: Omit<Receipt, "signature">) {
    this.db.run("INSERT OR REPLACE INTO issue_receipt VALUES (?, ?, ?, ?, ?, ?, ?)", [
      row.member_id, row.operation, row.request_key, row.input_hash, row.result, row.expires_at, this.signer.sign(this.parts(row)),
    ]);
  }
}
