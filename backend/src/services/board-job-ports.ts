// Ports for the Board jobs runtime (docs/design/board-jobs-runtime.md). The
// runtime decides scheduling policy (caps, backoff, outcomes); the
// repository owns the claim transaction, advisory lock and fenced writes.

export type BoardJobState = "queued" | "running" | "retry" | "paused" | "done" | "failed" | "canceled";

export interface BoardJobRecord {
  id: string;
  organizationId: string;
  kind: string;
  payloadVersion: number;
  payload: unknown;
  dedupeKey: string;
  state: BoardJobState;
  availableAt: Date;
  attempt: number;
  leaseOwner: string | null;
  leaseEpoch: bigint;
  leaseUntil: Date | null;
  cursor: unknown;
  lastErrorCode: string | null;
  /** Re-armable coalescing (board-work-tracking § 3.9): enqueues counted,
   *  the generation the current run started under, and the generation the
   *  last finished run covered. */
  requestedGeneration: bigint;
  claimedGeneration: bigint | null;
  completedGeneration: bigint;
}

export interface NewBoardJob {
  organizationId: string;
  kind: string;
  payloadVersion: number;
  payload: unknown;
  dedupeKey: string;
  /** Defaults to now. */
  availableAt?: Date;
  /** The new job's ID; generated when omitted. A board file's outbox chooses
   *  it so the caller knows it before the drain creates the job (S1i). An
   *  existing deduplication key keeps its job and ID. */
  id?: string;
  /** Re-armable kinds opt in: enqueueing an existing key requests another
   *  run (board-work-tracking § 3.9). One-shot kinds leave it unset, and an
   *  existing key is returned unchanged. */
  rearm?: boolean;
}

/** The kinds and payload versions a process can run. */
export interface BoardJobCapability {
  kind: string;
  payloadVersions: readonly number[];
}

export interface BoardJobClaimRequest {
  processId: string;
  capabilities: readonly BoardJobCapability[];
  /** Live leases across the deployment may not exceed this. */
  maxActive: number;
  leaseMs: number;
}

/** Proves the caller still holds the lease it claimed. */
export interface BoardJobFence {
  jobId: string;
  owner: string;
  epoch: bigint;
}

/** S1j-4: one run of a board-writing job, as a bucket board's file records
 *  it. `generation` is the job's claimed generation (0 for a one-shot kind)
 *  and `epoch` its lease epoch; both only grow. */
export interface BoardJobRun {
  jobId: string;
  generation: bigint;
  epoch: bigint;
}

/** S1j-4 (board-storage-sqlite-r2.md section 6): the authoritative checkpoint
 *  of a board-writing job on a bucket board lives in the board file, written
 *  inside the board write it covers; the Postgres cursor is only a hint. A
 *  stale worker cannot publish: either its upload loses the compare-and-swap
 *  to the new holder's takeover, or its write finds a newer run here. */
export interface BoardFileJobCheckpoints {
  /** The first board write under a lease: claims the file for this run. The
   *  same generation keeps the cursor (the run resumes, even after a finish
   *  whose Postgres transition was lost); a newer generation resets it. Null
   *  when the file already holds a newer epoch or generation: the caller is
   *  stale and must stop. */
  takeOver(run: BoardJobRun): Promise<{ cursor: unknown } | null>;
  /** Inside a later write by the same run: records the cursor only while the
   *  file is still this run's and the run hasn't finished. False: fenced
   *  out; roll the write back. */
  checkpoint(run: BoardJobRun, cursor: unknown): Promise<boolean>;
  /** The job's verified checkpoint, if any. */
  find(jobId: string): Promise<{ generation: bigint; epoch: bigint; cursor: unknown; finished: boolean } | null>;
  /** Marks the run finished. The row stays as the fencing watermark, so a
   *  worker delayed before its takeover still finds a newer epoch and stops
   *  (Codex review on #678). False when the file is no longer this run's. */
  finish(run: BoardJobRun): Promise<boolean>;
}

export type BoardJobTransition =
  | { state: "done" }
  | { state: "queued"; cursor: unknown; resetAttempts: boolean; notBefore?: Date }
  | { state: "retry"; delayMs: number; errorCode: string; attempt: number }
  | { state: "paused"; errorCode: string }
  | { state: "failed"; errorCode: string }
  | { state: "canceled"; errorCode: string };

export interface BoardJobRepository {
  /** One job per (organization, kind, dedupe key); returns the existing one.
   *  With `rearm`, one atomic upsert also requests another generation and
   *  re-queues a finished (done, canceled, failed) job from the beginning. */
  enqueue(job: NewBoardJob): Promise<{ job: BoardJobRecord; created: boolean }>;
  /** In one transaction under a deployment-wide advisory lock: recover
   *  expired leases, respect the global cap and one lease per tenant, pick the
   *  tenant that started least recently and claim its oldest eligible job. */
  claim(request: BoardJobClaimRequest): Promise<BoardJobRecord | null>;
  /** Inside a consumer's own transaction: records the cursor only while the
   *  fence holds (owner, epoch and an unexpired lease, by database time).
   *  The job row stays locked until that transaction ends, so page results
   *  and their cursor commit together, and a stale owner's writes roll back
   *  with the refused checkpoint (board-jobs-runtime.md § Claim, fairness
   *  and recovery). */
  checkpoint(fence: BoardJobFence, cursor: unknown): Promise<boolean>;
  /** Extends an unexpired lease; false when the fence no longer holds. */
  extendLease(fence: BoardJobFence, leaseMs: number): Promise<boolean>;
  /** Applies a transition only while the fence holds (owner, epoch and an
   *  unexpired lease, by database time). Releases the tenant slot. `done`
   *  records the run's generation as completed; when a newer one was
   *  requested meanwhile, the job is queued again with its cursor cleared. */
  transition(fence: BoardJobFence, to: BoardJobTransition): Promise<boolean>;
  /** Operator retry of a failed or paused job: same job, same cursor. */
  requeue(organizationId: string, jobId: string): Promise<boolean>;
  find(jobId: string): Promise<BoardJobRecord | null>;
  /** Deletes done/canceled receipts older than 7 days and failed ones older
   *  than 30 days; a done receipt only when no newer generation was
   *  requested. Returns how many were removed. */
  prune(): Promise<number>;
}

/** Operational counts without payloads, issue text or URLs. */
export interface BoardJobStats {
  byKind: Array<{ kind: string; queued: number; running: number; retry: number; paused: number; failed: number; oldestEligibleAgeMs: number | null }>;
  staleProcesses: number;
}

export interface BoardJobProcessRepository {
  /** Publishes this process's supported kinds and versions. */
  heartbeat(processId: string, capabilities: readonly BoardJobCapability[]): Promise<void>;
  /** Whether a process with a heartbeat newer than `maxAgeMs` supports the
   *  kind at this payload version. */
  hasFreshConsumer(kind: string, payloadVersion: number, maxAgeMs: number): Promise<boolean>;
  stats(staleAfterMs: number): Promise<BoardJobStats>;
}
