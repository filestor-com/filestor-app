import type { BoardJobRepository } from "./board-job-ports";
import type { IssueAuditDelivery, IssueAuditOutbox } from "./issue-audit-ports";
import type { IssueDatabase, IssueLocation, IssueStore } from "./issue-store-ports";

const BATCH = 100;
export const ISSUE_SWEEP_KIND = "issue_database.audit_sweep";

/** Schedule recovery before the first PUT. Only verified event IDs that have
 *  already committed in Postgres may be dropped from the next private copy. */
export class IssueAuditService {
  constructor(
    private readonly store: IssueStore,
    private readonly bind: (handle: IssueDatabase, scope: { organizationId: string; databaseId: string }) => IssueAuditOutbox,
    private readonly delivery: IssueAuditDelivery,
    private readonly jobs: Pick<BoardJobRepository, "enqueue">,
    private readonly report: (location: IssueLocation, error: unknown) => void,
  ) {}

  async write<T>(location: IssueLocation, apply: (handle: IssueDatabase, audit: IssueAuditOutbox) => Promise<T>, compact = false): Promise<T> {
    const organizationId = location.root.organizationId;
    const { databaseId } = location;
    await this.jobs.enqueue({
      kind: ISSUE_SWEEP_KIND, organizationId, dedupeKey: "issue-audit-sweep", payloadVersion: 1, payload: {}, rearm: true,
    });
    const result = await this.store.write(location, async (handle) => {
      const outbox = this.bind(handle, { organizationId, databaseId });
      const ids = outbox.page("", BATCH).map((event) => event.id);
      outbox.prune(await this.delivery.acknowledged(organizationId, databaseId, ids));
      return apply(handle, outbox);
    }, { compact });
    try {
      await this.drain(location);
    } catch (error) {
      this.report(location, error);
    }
    return result;
  }

  /** Continue by event UUID within this snapshot. A later pass always starts
   *  from the beginning so newly added or restored events cannot be skipped. */
  async drain(location: IssueLocation, after = "", shouldYield: () => boolean = () => false) {
    const { databaseId, root: { organizationId } } = location;
    return this.store.read(location, async (handle) => {
      const outbox = this.bind(handle, { organizationId, databaseId });
      for (;;) {
        if (shouldYield()) return after;
        const rows = outbox.page(after, BATCH);
        await this.delivery.deliver(organizationId, databaseId, rows);
        if (rows.length < BATCH) return null;
        after = rows[rows.length - 1]!.id;
      }
    });
  }
}
