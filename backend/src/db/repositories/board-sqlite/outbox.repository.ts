// The board file's outbox (S1i-1, docs/design/board-storage-sqlite-r2.md
// sections 5.1, 6 and 15.2). A bucket board's write runs inside a BoardStore
// transaction that may run again after a lost race or roll back, so it must
// not write Postgres. Its audit events, job enqueues and asset bookkeeping
// are appended here instead, committed exactly with the change, and drained
// into Postgres after the upload (S1i-2). Every row is signed with the
// server's key over the organization, board, event ID, kind and payload, so
// a row edited or planted by someone holding the bucket's credentials, or
// copied from another board, never reaches Postgres.
import type { BoardAssetWriteRecord } from "../../../services/board-asset-ports";
import type { Database } from "bun:sqlite";
import type { BoardDatabase, BoardOutboxKind, BoardOutboxRow, BoardRecordSigner } from "../../../services/board-store-ports";
import type { BoardAuditWriter } from "../../../services/board-ports";
import type { BoardJobRecord, BoardJobRepository, NewBoardJob } from "../../../services/board-job-ports";
import type { BoardAssetBookkeeping } from "../../../services/board-asset-ports";

export type { BoardOutboxKind, BoardOutboxRow };

/** A record in the board file failed its signature: it was changed outside
 *  Filestor. Callers treat the board as corrupt (section 7). */
export class BoardFileTamperedError extends Error {
  constructor(what: string) {
    super(`Board file record failed its signature: ${what}`);
    this.name = "BoardFileTamperedError";
  }
}

interface Scope { organizationId: string; boardId: string }

const parts = (scope: Scope, eventId: string, kind: string, payload: string) =>
  ["outbox", scope.organizationId, scope.boardId, eventId, kind, payload];

/** Whether an outbox row is the server's own for this organization and
 *  board. The drain checks every row before it reaches Postgres. */
export function verifyOutboxRow(signer: BoardRecordSigner, scope: Scope, row: { eventId: string; kind: string; payload: string; signature: string }): boolean {
  return signer.verify(parts(scope, row.eventId, row.kind, row.payload), row.signature);
}

export class SqliteBoardOutbox {
  private readonly db: Database;

  constructor(db: BoardDatabase, private readonly scope: Scope, private readonly signer: BoardRecordSigner) {
    this.db = db as unknown as Database;
  }

  append(kind: BoardOutboxKind, eventId: string, payload: unknown): void {
    const text = JSON.stringify(payload, (_key, value) => (typeof value === "bigint" ? value.toString() : value));
    this.db.run("INSERT INTO board_outbox (event_id, kind, payload, signature) VALUES (?, ?, ?, ?)",
      [eventId, kind, text, this.signer.sign(parts(this.scope, eventId, kind, text))]);
  }

  /** Rows after `afterSequence`, in order, each verified; a forged row throws. */
  list(afterSequence: bigint, limit: number): BoardOutboxRow[] {
    const rows = this.db.query("SELECT sequence, event_id, kind, payload, signature FROM board_outbox WHERE sequence > ? ORDER BY sequence LIMIT ?")
      .all(afterSequence, limit) as Array<{ sequence: bigint; event_id: string; kind: BoardOutboxKind; payload: string; signature: string }>;
    return rows.map((r) => {
      if (!verifyOutboxRow(this.signer, this.scope, { eventId: r.event_id, kind: r.kind, payload: r.payload, signature: r.signature })) {
        throw new BoardFileTamperedError(`outbox row ${r.sequence}`);
      }
      return { sequence: BigInt(r.sequence), eventId: r.event_id, kind: r.kind, payload: JSON.parse(r.payload) as unknown };
    });
  }

  /** Every row's event ID, unverified: only used to ask Postgres which
   *  events it has applied, so a forged ID can only keep a row. */
  eventIds(): string[] {
    return (this.db.query("SELECT event_id FROM board_outbox ORDER BY sequence").all() as Array<{ event_id: string }>).map((r) => r.event_id);
  }

  /** Removes the rows of events Postgres has applied (on a later write).
   *  By event ID, never by sequence: a restored file's new events may sit
   *  at or below a sequence already drained (S1i-2). */
  deleteEvents(eventIds: Iterable<string>): void {
    for (const id of eventIds) this.db.run("DELETE FROM board_outbox WHERE event_id = ?", [id]);
  }
}

/** Audit events for a bucket board: appended to the outbox and copied into
 *  `audit_log` by the drain, under the same event ID (section 5.1). */
export class SqliteBoardAuditOutbox implements BoardAuditWriter {
  constructor(private readonly outbox: SqliteBoardOutbox) {}

  async insert(row: Parameters<BoardAuditWriter["insert"]>[0]): Promise<void> {
    this.outbox.append("audit", row.id, { ...row, createdAt: row.createdAt.toISOString() });
  }
}

/** Job enqueues for a bucket board (section 6). The outbox chooses the job's
 *  ID and the drain creates the job with it, so a caller that needs the ID
 *  (an asset purge) has it now. The returned record is the job as the drain
 *  will create it for a new deduplication key. */
export class SqliteBoardJobOutbox implements Pick<BoardJobRepository, "enqueue"> {
  constructor(private readonly outbox: SqliteBoardOutbox, private readonly now: () => Date = () => new Date()) {}

  async enqueue(job: NewBoardJob): Promise<{ job: BoardJobRecord; created: boolean }> {
    const id = crypto.randomUUID();
    const availableAt = job.availableAt ?? this.now();
    this.outbox.append("job", id, { ...job, id, availableAt: availableAt.toISOString() });
    return {
      created: true,
      job: {
        id, organizationId: job.organizationId, kind: job.kind, payloadVersion: job.payloadVersion, payload: job.payload,
        dedupeKey: job.dedupeKey, state: "queued", availableAt, attempt: 0, leaseOwner: null, leaseEpoch: 0n, leaseUntil: null,
        cursor: null, lastErrorCode: null, requestedGeneration: 1n, claimedGeneration: null, completedGeneration: 0n,
      },
    };
  }
}

/** Asset bookkeeping for a bucket board's write: the writes go to the outbox
 *  (section 15.2), the reads to Postgres. No quota lock is needed (D9). */
export class SqliteBoardAssetBookkeepingOutbox implements BoardAssetBookkeeping {
  constructor(private readonly outbox: SqliteBoardOutbox, private readonly postgres: Pick<BoardAssetBookkeeping, "lockWrite" | "latestWriteDeadline" | "findPurge">) {}

  async lockOrganization(_organizationId: string): Promise<boolean> {
    return true;
  }

  async insertWrite(write: Parameters<BoardAssetBookkeeping["insertWrite"]>[0]): Promise<void> {
    this.outbox.append("asset_write", crypto.randomUUID(), { ...write, writeDeadline: write.writeDeadline.toISOString() });
  }

  async settleWrite(writeId: string, state: "settled" | "uncertain"): Promise<void> {
    this.outbox.append("asset_write_settle", crypto.randomUUID(), { writeId, state });
  }

  async insertPurge(purge: Parameters<BoardAssetBookkeeping["insertPurge"]>[0]): Promise<void> {
    this.outbox.append("asset_purge", crypto.randomUUID(), { ...purge, sweepAfter: purge.sweepAfter.toISOString() });
  }

  async recordPass(purgeId: string, pass: "immediate" | "first" | "final", deleted: number, at: Date): Promise<void> {
    this.outbox.append("asset_purge_pass", crypto.randomUUID(), { purgeId, pass, deleted, at: at.toISOString() });
  }

  async addDeleted(purgeId: string, deleted: number): Promise<void> {
    this.outbox.append("asset_purge_deleted", crypto.randomUUID(), { purgeId, deleted });
  }

  /** The write intents this file's outbox has not yet drained, in order,
   *  over what Postgres has: a reservation whose drain failed is still
   *  this board's live intent (Codex review on #682). Rows are verified. */
  private pendingWrites(seed: ReadonlyMap<string, BoardAssetWriteRecord>): Map<string, BoardAssetWriteRecord> {
    const writes = new Map(seed);
    for (const row of this.outbox.list(0n, Number.MAX_SAFE_INTEGER)) {
      const p = row.payload as Record<string, unknown>;
      if (row.kind === "asset_write" && !writes.has(String(p.id))) {
        writes.set(String(p.id), {
          id: String(p.id), organizationId: String(p.organizationId), assetId: String(p.assetId), objectKey: String(p.objectKey),
          generation: BigInt(String(p.generation)), writeDeadline: new Date(String(p.writeDeadline)), state: "active",
        });
      }
      if (row.kind === "asset_write_settle") {
        const write = writes.get(String(p.writeId));
        if (write) writes.set(write.id, { ...write, state: p.state === "uncertain" ? "uncertain" : "settled" });
      }
    }
    return writes;
  }

  async lockWrite(writeId: string): Promise<BoardAssetWriteRecord | null> {
    const stored = await this.postgres.lockWrite(writeId);
    return this.pendingWrites(stored ? new Map([[writeId, stored]]) : new Map()).get(writeId) ?? null;
  }

  async latestWriteDeadline(objectKeys: readonly string[]): Promise<Date | null> {
    const stored = await this.postgres.latestWriteDeadline(objectKeys);
    const keys = new Set(objectKeys);
    let latest = stored;
    for (const write of this.pendingWrites(new Map()).values()) {
      if (write.state === "active" && keys.has(write.objectKey) && (latest === null || write.writeDeadline > latest)) latest = write.writeDeadline;
    }
    return latest;
  }

  findPurge(purgeId: string) { return this.postgres.findPurge(purgeId); }
}
