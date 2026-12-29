import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import { BOARD_OUTBOX_SWEEP_INTERVAL_MS } from "./board-outbox-sweep.consumer";
import { ISSUE_SWEEP_KIND, type IssueAuditService } from "./issue-audit.service";
import type { IssueAuditDelivery } from "./issue-audit-ports";
import { IssueStorageError } from "./issue-store-ports";

export class IssueAuditSweepConsumer implements BoardJobConsumer {
  readonly kind = ISSUE_SWEEP_KIND;
  readonly payloadVersions = [1];

  constructor(private readonly audit: IssueAuditService, private readonly delivery: IssueAuditDelivery) {}

  async run({ job, deadline, signal }: BoardJobSlice): Promise<BoardJobOutcome> {
    const raw = job.cursor as { id?: unknown; after?: unknown } | null;
    const cursor = raw && typeof raw.id === "string" && typeof raw.after === "string" ? { id: raw.id, after: raw.after } : null;
    if (raw !== null && !cursor) throw new BoardJobPayloadError();
    const exhausted = () => signal.aborted || Date.now() >= deadline - 250;
    for (const id of await this.delivery.databaseIds(job.organizationId)) {
      if (cursor && id < cursor.id) continue;
      const after = cursor?.id === id ? cursor.after : "";
      if (exhausted()) return { kind: "yield", cursor: { id, after } };
      try {
        const location = await this.delivery.locate(job.organizationId, id);
        if (!location) continue;
        const next = await this.audit.drain(location, after, exhausted);
        if (next !== null) return { kind: "yield", cursor: { id, after: next } };
      } catch (error) {
        // One unavailable or untrusted bucket must not starve the rest.
        if (!(error instanceof IssueStorageError) && !(error instanceof Error && error.name === "IssueFileTamperedError")) throw error;
      }
    }
    return { kind: "yield", cursor: null, notBefore: new Date(Date.now() + BOARD_OUTBOX_SWEEP_INTERVAL_MS) };
  }
}
