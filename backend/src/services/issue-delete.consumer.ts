import { IssueStorageError, type IssueLocation, type IssueStore } from "./issue-store-ports";
import type { IssueAuditService } from "./issue-audit.service";
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";

export const ISSUE_DELETE_KIND = "issue_database.delete";
export const ISSUE_DELETE_VERSION = 1;

export interface IssueDeletionRepository {
  locate(organizationId: string, id: string): Promise<IssueLocation | "active" | null>;
  finish(organizationId: string, id: string): Promise<void>;
}

export class IssueDeleteConsumer implements BoardJobConsumer {
  readonly kind = ISSUE_DELETE_KIND;
  readonly payloadVersions = [ISSUE_DELETE_VERSION];

  constructor(
    private readonly deletion: IssueDeletionRepository,
    private readonly store: Pick<IssueStore, "destroy">,
    private readonly audit: Pick<IssueAuditService, "drain">,
  ) {}

  async run({ job, signal, deadline }: BoardJobSlice): Promise<BoardJobOutcome> {
    const id = (job.payload as { databaseId?: unknown } | null)?.databaseId;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
      throw new BoardJobPayloadError();
    }
    const location = await this.deletion.locate(job.organizationId, id);
    if (!location) return { kind: "done" };
    if (location === "active") return { kind: "cancel", code: "ISSUE_DATABASE_NOT_DELETING" };
    const after = (job.cursor as { after?: unknown } | null)?.after ?? "";
    if (typeof after !== "string") throw new BoardJobPayloadError();
    signal.throwIfAborted();
    try {
      const next = await this.audit.drain(location, after, () => signal.aborted || Date.now() >= deadline - 250);
      if (next !== null) return { kind: "yield", cursor: { after: next } };
    } catch (error) {
      // A retry after destroy but before finish has no file left to drain.
      // Transport failures and invalid files must still block purging.
      if (!(error instanceof IssueStorageError && error.missing)) throw error;
    }
    signal.throwIfAborted();
    await this.store.destroy(location);
    signal.throwIfAborted();
    await this.deletion.finish(job.organizationId, id);
    return { kind: "done" };
  }
}
