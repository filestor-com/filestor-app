// Board-writing jobs' checkpoints in one board's SQLite database (S1j-4,
// docs/design/board-storage-sqlite-r2.md sections 6 and 15.7). Implements
// BoardFileJobCheckpoints: one signed row per job holding its run's
// generation, lease epoch, cursor and whether it finished. Each row is signed
// over organization, board, job, generation, epoch, cursor and the finished
// flag, so a forged, edited or transplanted row is refused as tampered. A
// finished run keeps its row: it is the fencing watermark that stops a worker
// delayed before its takeover. A customer restoring an older
// file restores an older, validly signed checkpoint: the job then resumes
// from that earlier cursor and repeats pages, whose writes are idempotent.
import type { Database } from "bun:sqlite";
import type { BoardDatabase, BoardRecordSigner } from "../../../services/board-store-ports";
import type { BoardFileJobCheckpoints, BoardJobRun } from "../../../services/board-job-ports";
import { BoardFileTamperedError } from "./outbox.repository";

type Row = { job_id: string; generation: bigint; epoch: bigint; cursor: string; finished: bigint; signature: string };

export class SqliteBoardJobCheckpoints implements BoardFileJobCheckpoints {
  private readonly db: Database;

  constructor(db: BoardDatabase, private readonly scope: { organizationId: string; boardId: string }, private readonly signer: BoardRecordSigner) {
    this.db = db as unknown as Database;
  }

  private parts(jobId: string, generation: bigint, epoch: bigint, cursor: string, finished: boolean): string[] {
    return ["job_checkpoint", this.scope.organizationId, this.scope.boardId, jobId, generation.toString(), epoch.toString(), cursor, finished ? "finished" : "running"];
  }

  /** The job's row, verified; throws when its signature fails. */
  private row(jobId: string): Row | null {
    const row = this.db.query("SELECT job_id, generation, epoch, cursor, finished, signature FROM board_job_checkpoint WHERE job_id = ?").get(jobId) as Row | null;
    if (row && !this.signer.verify(this.parts(jobId, BigInt(row.generation), BigInt(row.epoch), row.cursor, Number(row.finished) === 1), row.signature)) {
      throw new BoardFileTamperedError(`job checkpoint ${jobId}`);
    }
    return row;
  }

  private store(run: BoardJobRun, cursor: string, finished = false): void {
    this.db.run(`INSERT INTO board_job_checkpoint (job_id, generation, epoch, cursor, finished, signature) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (job_id) DO UPDATE SET generation = excluded.generation, epoch = excluded.epoch, cursor = excluded.cursor,
        finished = excluded.finished, signature = excluded.signature`,
      [run.jobId, run.generation, run.epoch, cursor, finished ? 1 : 0, this.signer.sign(this.parts(run.jobId, run.generation, run.epoch, cursor, finished))]);
  }

  private static owns(row: Row, run: BoardJobRun): boolean {
    return BigInt(row.generation) === run.generation && BigInt(row.epoch) === run.epoch;
  }

  async takeOver(run: BoardJobRun): Promise<{ cursor: unknown } | null> {
    const row = this.row(run.jobId);
    if (row && (BigInt(row.generation) > run.generation || BigInt(row.epoch) > run.epoch)) return null;
    // The same generation resumes its cursor; a new one starts over. A new
    // lease on a finished run (its Postgres transition was lost) resumes too.
    const cursor = row && BigInt(row.generation) === run.generation ? row.cursor : "null";
    if (!row || !SqliteBoardJobCheckpoints.owns(row, run)) this.store(run, cursor);
    else if (Number(row.finished) === 1) return null;
    return { cursor: JSON.parse(cursor) };
  }

  async checkpoint(run: BoardJobRun, cursor: unknown): Promise<boolean> {
    const row = this.row(run.jobId);
    if (!row || !SqliteBoardJobCheckpoints.owns(row, run) || Number(row.finished) === 1) return false;
    this.store(run, JSON.stringify(cursor ?? null));
    return true;
  }

  async find(jobId: string): Promise<{ generation: bigint; epoch: bigint; cursor: unknown; finished: boolean } | null> {
    const row = this.row(jobId);
    return row ? { generation: BigInt(row.generation), epoch: BigInt(row.epoch), cursor: JSON.parse(row.cursor), finished: Number(row.finished) === 1 } : null;
  }

  async finish(run: BoardJobRun): Promise<boolean> {
    const row = this.row(run.jobId);
    if (!row || !SqliteBoardJobCheckpoints.owns(row, run)) return false;
    // The row stays as the watermark (Codex review on #678).
    if (Number(row.finished) === 0) this.store(run, row.cursor, true);
    return true;
  }
}
