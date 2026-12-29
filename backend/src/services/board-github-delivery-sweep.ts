// Delivery retention (docs/design/board-github.md § G3 contract, Records):
// processed deliveries are deleted seven days after processing. Whoever
// marks deliveries processed queues one delayed sweep for that day, so an
// idle workspace is cleaned up too; the sweep needs no GitHub App.
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardJobRepository } from "./board-job-ports";
import { GITHUB_DELIVERY_SWEEP_JOB_KIND, GITHUB_DELIVERY_SWEEP_JOB_VERSION, type GitHubDeliveryRepository } from "./board-github-ports";

export const DELIVERY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Queues the sweep that deletes what was processed on `processedAt`'s day. */
export async function queueDeliverySweep(jobs: Pick<BoardJobRepository, "enqueue">, organizationId: string, processedAt: Date): Promise<void> {
  const day = new Date(Math.floor(processedAt.getTime() / DAY_MS) * DAY_MS);
  await jobs.enqueue({
    organizationId, kind: GITHUB_DELIVERY_SWEEP_JOB_KIND, payloadVersion: GITHUB_DELIVERY_SWEEP_JOB_VERSION, payload: {},
    dedupeKey: `delivery-sweep:${day.toISOString().slice(0, 10)}`,
    // The day's last delivery is past retention a day after its first.
    availableAt: new Date(day.getTime() + DELIVERY_RETENTION_MS + DAY_MS),
  });
}

export class BoardGitHubDeliverySweepConsumer implements BoardJobConsumer {
  readonly kind = GITHUB_DELIVERY_SWEEP_JOB_KIND;
  readonly payloadVersions = [GITHUB_DELIVERY_SWEEP_JOB_VERSION] as const;
  private readonly now: () => Date;

  constructor(private readonly deps: { deliveries: Pick<GitHubDeliveryRepository, "sweepProcessed">; now?: () => Date }) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const payload = slice.job.payload as Record<string, unknown> | null;
    if (payload === null || typeof payload !== "object" || Object.keys(payload).length > 0) throw new BoardJobPayloadError();
    await this.deps.deliveries.sweepProcessed(slice.job.organizationId, new Date(this.now().getTime() - DELIVERY_RETENTION_MS));
    return { kind: "done" };
  }
}
