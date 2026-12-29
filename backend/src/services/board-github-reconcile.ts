// Reconciliation (docs/design/board-github.md § G3 contract, G3c; PRLINK L2).
// J1 has no scheduler, so each run queues the binding's next: one delayed job
// per binding and 15-minute slot. Each run re-arms the pull-request link's
// reconciliation (P2b-3), which lists the repository's recently updated pull
// requests. A link paused for access keeps its chain, which re-arms an access
// check instead (FIX-89, docs/design/board-github-access-resume.md); a link
// that stopped otherwise (unlinked, removing) ends the chain. Issue
// sync and its daily snapshot went with imports
// (docs/design/board-github-imports-removed.md); every binding is a
// pull-request link since migration 0086.
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardJobRepository } from "./board-job-ports";
import { prReconcileJob } from "./board-github-pr-reconcile.consumer";
import { accessCheckJob, pausedForAccess } from "./board-github-access-check.consumer";
import { GITHUB_RECONCILE_JOB_KIND, GITHUB_RECONCILE_JOB_VERSION, type GitHubControlUnitOfWork } from "./board-github-ports";

export const RECONCILE_INTERVAL_MS = 15 * 60 * 1000;

/** Queues the binding's next reconciliation, at the end of the next slot. */
export async function queueReconcile(jobs: Pick<BoardJobRepository, "enqueue">, organizationId: string, bindingId: string, now: Date): Promise<void> {
  const slot = Math.floor(now.getTime() / RECONCILE_INTERVAL_MS) + 1;
  await jobs.enqueue({
    organizationId, kind: GITHUB_RECONCILE_JOB_KIND, payloadVersion: GITHUB_RECONCILE_JOB_VERSION, payload: { bindingId },
    dedupeKey: `reconcile:${bindingId}:${slot}`, availableAt: new Date(slot * RECONCILE_INTERVAL_MS),
  });
}

function parsePayload(value: unknown): { bindingId: string } {
  const p = value as Record<string, unknown> | null;
  if (typeof p?.bindingId === "string" && p.bindingId.length > 0 && p.bindingId.length <= 128) return { bindingId: p.bindingId };
  throw new BoardJobPayloadError();
}


export class BoardGitHubReconcileConsumer implements BoardJobConsumer {
  readonly kind = GITHUB_RECONCILE_JOB_KIND;
  readonly payloadVersions = [GITHUB_RECONCILE_JOB_VERSION] as const;
  private readonly now: () => Date;

  constructor(private readonly deps: {
    uow: GitHubControlUnitOfWork;
    now?: () => Date;
  }) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const org = slice.job.organizationId;
    const { bindingId } = parsePayload(slice.job.payload);
    // The next slot follows this run's own, even if the clock lags the database's.
    const after = new Date(Math.max(this.now().getTime(), slice.job.availableAt.getTime()));
    await this.deps.uow.run(async (tx) => {
      const binding = await tx.bindings.lockById(org, bindingId);
      if (binding?.status === "complete") {
        await queueReconcile(tx.jobs, org, bindingId, after);
        await tx.jobs.enqueue(prReconcileJob(org, bindingId));
      } else if (pausedForAccess(binding)) {
        await queueReconcile(tx.jobs, org, bindingId, after);
        await tx.jobs.enqueue(accessCheckJob(org, bindingId));
      }
    });
    return { kind: "done" };
  }
}
