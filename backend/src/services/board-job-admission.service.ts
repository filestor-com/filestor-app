// Job admission (docs/design/board-jobs-runtime.md § Process and deployment
// decision). A producer refuses a new consumer-specific command with 503
// BOARD_JOBS_UNAVAILABLE unless a process with a fresh heartbeat supports
// that kind and payload version. Stored work survives an outage either way.
import { BoardError } from "./board-errors";
import type { BoardJobProcessRepository } from "./board-job-ports";

/** A process heartbeat older than this no longer admits work. */
export const BOARD_JOB_HEARTBEAT_EXPIRY_MS = 30_000;

export class BoardJobAdmission {
  private closed = false;

  constructor(private readonly processes: BoardJobProcessRepository | null) {}

  /** Shutdown step: no new job-backed command is admitted by this process. */
  close(): void {
    this.closed = true;
  }

  async requireConsumer(kind: string, payloadVersion: number): Promise<void> {
    if (this.closed || this.processes === null
      || !(await this.processes.hasFreshConsumer(kind, payloadVersion, BOARD_JOB_HEARTBEAT_EXPIRY_MS))) {
      throw new BoardError("BOARD_JOBS_UNAVAILABLE");
    }
  }
}
