import { BOARD_ROLE_POLICY } from "./board-access.service";
import type { BoardAuditWriter } from "./board-ports";
import { BOARD_RECEIPT_TTL_MS, requestHash, requireRequestKey } from "./board-receipts";
import type { IssueAuditDelivery } from "./issue-audit-ports";
import type { IssueAuditService } from "./issue-audit.service";
import type { IssueCatalogService, ReadableIssueDatabase } from "./issue-catalog.service";
import { IssueError, receiptFailure } from "./issue-errors";
import { IssueStorageError, type IssueDatabase, type IssueStore } from "./issue-store-ports";
import type { RequestContext } from "./request-context";
import type { TicketCommand, TicketFile, TicketMembers } from "./ticket-ports";

export interface TicketTransaction extends TicketFile {
  access: ReadableIssueDatabase;
  audit: BoardAuditWriter;
}

function storageFailure(error: unknown): never {
  if (error instanceof Error && error.name === "IssueFileTamperedError") throw new IssueError("ISSUE_DATABASE_STORAGE_CORRUPT");
  if (error instanceof IssueStorageError) {
    switch (error.code) {
      case "ISSUE_DATABASE_STORAGE_BUSY":
      case "ISSUE_DATABASE_STORAGE_FULL":
      case "ISSUE_DATABASE_STORAGE_CORRUPT":
        throw new IssueError(error.code);
      default: throw new IssueError("ISSUE_DATABASE_STORAGE_UNAVAILABLE");
    }
  }
  receiptFailure(error);
}

/** One access check before touching storage, then fresh authorization inside
 *  every conditional write attempt. No external side effects inside apply. */
export class TicketFileService {
  constructor(
    private readonly catalog: Pick<IssueCatalogService, "get">,
    private readonly locator: Pick<IssueAuditDelivery, "locate">,
    private readonly store: Pick<IssueStore, "read">,
    private readonly delivery: Pick<IssueAuditService, "write">,
    private readonly bind: (handle: IssueDatabase, scope: { organizationId: string; databaseId: string }) => TicketFile,
    readonly members: TicketMembers,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async read<T>(ctx: RequestContext, databaseId: string, read: (file: TicketFile, access: ReadableIssueDatabase) => T | Promise<T>): Promise<T> {
    const access = await this.catalog.get(ctx, databaseId);
    const scope = { organizationId: ctx.organizationId, databaseId };
    const location = await this.locator.locate(scope.organizationId, databaseId);
    if (!location) throw new IssueError("ISSUE_DATABASE_NOT_FOUND");
    try {
      return await this.store.read(location, (handle) => read(this.bind(handle, scope), access));
    } catch (error) {
      storageFailure(error);
    }
  }

  private async writable(command: TicketCommand, authority: "write" | "manage" | "redact") {
    const access = await this.catalog.get(command.ctx, command.databaseId);
    if (authority === "redact") return access;
    if (access.database.archivedAt) throw new IssueError("ISSUE_DATABASE_ARCHIVED");
    if (!access.capabilities[authority]) throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
    return access;
  }

  async write(command: TicketCommand, operation: string, input: unknown,
    apply: (tx: TicketTransaction) => Promise<Record<string, string>>,
    authority: "write" | "manage" | "redact" = "write") {
    const { ctx, databaseId } = command;
    const { organizationId } = ctx;
    await this.writable(command, authority);
    const location = await this.locator.locate(organizationId, databaseId);
    if (!location) throw new IssueError("ISSUE_DATABASE_NOT_FOUND");
    try {
      const requestKey = requireRequestKey(command.requestKey);
      const hash = requestHash(ctx, operation, { databaseId, input });
      return await this.delivery.write(location, async (handle, audit) => {
        const access = await this.writable(command, authority);
        const file = this.bind(handle, { organizationId, databaseId });
        const actorMemberId = await file.receipts.findMemberId(organizationId, ctx.user.id);
        if (!actorMemberId) throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
        const key = { organizationId, actorMemberId, requestKey, operation };
        const acquired = await file.receipts.acquire(key, hash, new Date(this.now().getTime() + BOARD_RECEIPT_TTL_MS));
        if (acquired.kind === "key_reused") throw new IssueError("IDEMPOTENCY_KEY_REUSED");
        if (acquired.kind === "replay") return { ids: acquired.result.ids, replayed: true };
        const ids = await apply({ ...file, audit, access });
        await file.receipts.complete(key, { ids, status: operation === "ticket.create" || operation === "ticket.comment" ? 201 : 200 });
        return { ids, replayed: false };
      }, authority === "redact");
    } catch (error) {
      storageFailure(error);
    }
  }

  async assertAssignable(ctx: RequestContext, memberId: string | null) {
    if (memberId && !await this.members.isAssignable(ctx.organizationId, memberId, BOARD_ROLE_POLICY)) {
      throw new IssueError("TICKET_ASSIGNEE_INELIGIBLE");
    }
  }
}
