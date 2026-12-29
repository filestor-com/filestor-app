// Hosts the jobs runtime inside the long-running backend process
// (docs/design/board-jobs-runtime.md § Process and deployment decision,
// § Shutdown contract). Infrastructure: owns the poll and heartbeat timers;
// constructed only at the composition root. Each slice is registered with
// the background-task tracker so the shutdown drain waits for it, and
// anything still running when the drain deadline passes is aborted.
import type { BoardJobProcessRepository } from "./board-job-ports";
import type { BoardJobRuntime } from "./board-job-runtime.service";
import { BOARD_JOB_HEARTBEAT_EXPIRY_MS } from "./board-job-admission.service";

export interface BoardJobHostOptions {
  processId: string;
  /** Concurrent slices in this process; the database still caps live
   *  leases across the deployment at 4 and at 1 per tenant. */
  maxConcurrentSlices?: number;
  pollMs?: number;
  jitterMs?: number;
  heartbeatMs?: number;
  statsMs?: number;
  random?: () => number;
  /** The background-task tracker (backgroundTasks.run in production). */
  track: (label: string, work: () => Promise<unknown>) => Promise<void>;
  log?: Pick<Console, "log" | "warn" | "error">;
}

/** An eligible job older than this (outside provider backoff) is alerted. */
export const BOARD_JOB_STALE_QUEUE_MS = 5 * 60 * 1000;

export class BoardJobHost {
  private running = 0;
  private stopped = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  /** Aborted by `abortRemaining`: cancels running slices. */
  private readonly abort = new AbortController();
  /** Aborted by `stop`: a claim still pending then starts no work. */
  private readonly stopping = new AbortController();

  constructor(
    private readonly runtime: BoardJobRuntime,
    private readonly processes: BoardJobProcessRepository,
    private readonly options: BoardJobHostOptions,
  ) {}

  private get log() {
    return this.options.log ?? console;
  }

  async start(): Promise<void> {
    await this.beat();
    // Shutdown may have begun while the first heartbeat was pending.
    if (this.stopped) return;
    this.heartbeatTimer = setInterval(() => { void this.beat(); }, this.options.heartbeatMs ?? 10_000);
    if (this.options.statsMs !== 0) this.statsTimer = setInterval(() => { void this.report(); }, this.options.statsMs ?? 60_000);
    this.schedule(0);
  }

  private async beat(): Promise<void> {
    try {
      await this.processes.heartbeat(this.options.processId, this.runtime.capabilities);
    } catch (error) {
      this.log.error("board jobs: heartbeat failed", error);
    }
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.pollTimer = setTimeout(() => { void this.poll(); }, delayMs);
  }

  /** Starts slices until a claim comes back empty or local capacity is
   *  full. Each slice is tracked so the shutdown drain waits for it. */
  private async poll(): Promise<void> {
    while (!this.stopped && this.running < (this.options.maxConcurrentSlices ?? 4)) {
      this.running += 1;
      const claimed = await new Promise<boolean>((settle) => {
        void this.options.track("board-job.slice", async () => {
          try {
            const result = await this.runtime.tick(this.abort.signal, () => settle(true), this.stopping.signal);
            if (result === "idle") settle(false);
          } catch (error) {
            settle(false);
            this.log.error("board jobs: slice failed", error);
          } finally {
            this.running -= 1;
          }
        });
      });
      if (!claimed) break;
    }
    const jitter = (this.options.jitterMs ?? 250) * (2 * (this.options.random ?? Math.random)() - 1);
    this.schedule(Math.max(0, (this.options.pollMs ?? 2_000) + jitter));
  }

  private async report(): Promise<void> {
    try {
      const stats = await this.processes.stats(BOARD_JOB_HEARTBEAT_EXPIRY_MS);
      this.log.log(`board jobs: ${JSON.stringify(stats)}`);
      for (const kind of stats.byKind) {
        if (kind.oldestEligibleAgeMs !== null && kind.oldestEligibleAgeMs > BOARD_JOB_STALE_QUEUE_MS) {
          this.log.warn(`board jobs: ${kind.kind} has an eligible job waiting ${Math.round(kind.oldestEligibleAgeMs / 1000)}s`);
        }
      }
    } catch (error) {
      this.log.error("board jobs: stats failed", error);
    }
  }

  /** Shutdown step 1: stop polling and heartbeats; no new slice starts.
   *  Running slices keep going until the drain deadline. */
  stop(): void {
    this.stopped = true;
    this.stopping.abort();
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.statsTimer) clearInterval(this.statsTimer);
  }

  /** After the drain deadline: abort unfinished slices. A slice that still
   *  commits before the database closes is fenced; otherwise its lease
   *  expires and another process recovers it. */
  abortRemaining(): void {
    this.abort.abort();
  }

  get activeSlices(): number {
    return this.running;
  }
}
