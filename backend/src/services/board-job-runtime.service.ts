// Board jobs runtime (docs/design/board-jobs-runtime.md § Claim, fairness and
// recovery). One tick claims at most one job, runs one bounded consumer
// slice under a heartbeated lease, and applies the outcome only while the
// lease still holds. Processing is at least once: consumers upsert stable
// identities and commit cursors atomically with their results.
import type {
  BoardJobCapability, BoardJobFence, BoardJobRecord, BoardJobRepository, BoardJobTransition,
} from "./board-job-ports";

export interface BoardJobSlice {
  job: BoardJobRecord;
  /** Aborted when the lease is lost or the process stops. */
  signal: AbortSignal;
  /** Epoch milliseconds by which the slice should yield (5 seconds). */
  deadline: number;
}

export type BoardJobOutcome =
  /** Finished; the receipt is retained for 7 days. */
  | { kind: "done" }
  /** Progress was committed; requeue with this cursor (resets failures),
   *  eligible again at `notBefore` when given (a scheduled later pass). */
  | { kind: "yield"; cursor: unknown; notBefore?: Date }
  /** Transient failure; a longer provider Retry-After wins over backoff. */
  | { kind: "retry"; code: string; retryAfterMs?: number }
  /** Permission or billing loss: stop until an operator or event resumes it. */
  | { kind: "pause"; code: string }
  /** Malformed payload or permanent error: no retry. */
  | { kind: "fail"; code: string }
  /** The target is gone. */
  | { kind: "cancel"; code: string };

export interface BoardJobConsumer extends BoardJobCapability {
  run(slice: BoardJobSlice): Promise<BoardJobOutcome>;
}

/** A consumer throws this for a payload it cannot parse: fail, never retry. */
export class BoardJobPayloadError extends Error {
  constructor(message = "Malformed job payload") {
    super(message);
    this.name = "BoardJobPayloadError";
  }
}

export interface BoardJobRuntimeOptions {
  processId: string;
  /** Live leases across the deployment (4, not 4 per replica). */
  maxActive?: number;
  leaseMs?: number;
  heartbeatMs?: number;
  sliceMs?: number;
  /** Consecutive transient failures before a job is marked failed. */
  maxTransientFailures?: number;
  random?: () => number;
  now?: () => number;
}

export const BOARD_JOB_BACKOFF_CAP_MS = 15 * 60 * 1000;

/** 2, 4, 8 … seconds with ±20% jitter, capped at 15 minutes. */
export function boardJobBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(2 ** Math.max(1, attempt) * 1000, BOARD_JOB_BACKOFF_CAP_MS);
  return Math.min(Math.round(base * (0.8 + 0.4 * random())), BOARD_JOB_BACKOFF_CAP_MS);
}

export type BoardJobTickResult = "idle" | "applied" | "lease_lost";

export class BoardJobRuntime {
  private readonly consumers = new Map<string, BoardJobConsumer>();
  private readonly maxActive: number;
  private readonly leaseMs: number;
  private readonly heartbeatMs: number;
  private readonly sliceMs: number;
  private readonly maxTransientFailures: number;
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(private readonly repo: BoardJobRepository, consumers: readonly BoardJobConsumer[], private readonly options: BoardJobRuntimeOptions) {
    for (const consumer of consumers) {
      if (this.consumers.has(consumer.kind)) throw new Error(`Duplicate job consumer ${consumer.kind}`);
      this.consumers.set(consumer.kind, consumer);
    }
    this.maxActive = options.maxActive ?? 4;
    this.leaseMs = options.leaseMs ?? 60_000;
    this.heartbeatMs = options.heartbeatMs ?? 10_000;
    this.sliceMs = options.sliceMs ?? 5_000;
    this.maxTransientFailures = options.maxTransientFailures ?? 10;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
  }

  get capabilities(): BoardJobCapability[] {
    return [...this.consumers.values()].map((c) => ({ kind: c.kind, payloadVersions: [...c.payloadVersions] }));
  }

  /** Claims and runs at most one slice. `onClaimed` fires as soon as a job
   *  is leased, before its slice runs, so a host can claim the next one. */
  async tick(external?: AbortSignal, onClaimed?: () => void, startGate?: AbortSignal): Promise<BoardJobTickResult> {
    // Abort events are not replayed to late listeners: check the state too.
    // `startGate` (shutdown has begun) stops new work from starting without
    // cancelling slices already running; `external` cancels both.
    if (external?.aborted || startGate?.aborted) return "idle";
    const job = await this.repo.claim({ processId: this.options.processId, capabilities: this.capabilities, maxActive: this.maxActive, leaseMs: this.leaseMs });
    if (!job) return "idle";
    onClaimed?.();
    const consumer = this.consumers.get(job.kind)!;
    const fence: BoardJobFence = { jobId: job.id, owner: this.options.processId, epoch: job.leaseEpoch };
    if (external?.aborted || startGate?.aborted) {
      // Cancelled or shut down while claiming: release the lease without
      // starting work.
      const released = await this.repo.transition(fence, { state: "queued", cursor: job.cursor, resetAttempts: false });
      return released ? "applied" : "lease_lost";
    }
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    external?.addEventListener("abort", onExternalAbort, { once: true });
    const heartbeat = setInterval(() => {
      void this.repo.extendLease(fence, this.leaseMs).then((held) => { if (!held) controller.abort(); }, () => controller.abort());
    }, this.heartbeatMs);
    let outcome: BoardJobOutcome;
    try {
      outcome = await consumer.run({ job, signal: controller.signal, deadline: this.now() + this.sliceMs });
    } catch (error) {
      outcome = error instanceof BoardJobPayloadError
        ? { kind: "fail", code: "BOARD_JOB_PAYLOAD_INVALID" }
        : { kind: "retry", code: "BOARD_JOB_CONSUMER_ERROR" };
    } finally {
      clearInterval(heartbeat);
      external?.removeEventListener("abort", onExternalAbort);
    }
    return (await this.repo.transition(fence, this.transition(job, outcome))) ? "applied" : "lease_lost";
  }

  private transition(job: BoardJobRecord, outcome: BoardJobOutcome): BoardJobTransition {
    switch (outcome.kind) {
      case "done": return { state: "done" };
      case "yield": return { state: "queued", cursor: outcome.cursor, resetAttempts: true, notBefore: outcome.notBefore };
      case "pause": return { state: "paused", errorCode: outcome.code };
      case "fail": return { state: "failed", errorCode: outcome.code };
      case "cancel": return { state: "canceled", errorCode: outcome.code };
      case "retry": {
        const attempt = job.attempt + 1;
        if (attempt >= this.maxTransientFailures) return { state: "failed", errorCode: outcome.code };
        const delayMs = Math.max(boardJobBackoffMs(attempt, this.random), outcome.retryAfterMs ?? 0);
        return { state: "retry", delayMs, errorCode: outcome.code, attempt };
      }
    }
  }
}
