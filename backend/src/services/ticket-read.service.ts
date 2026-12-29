import type { TicketPath } from "@filestor/shared/ticket-tree";
import { BOARD_ROLE_POLICY } from "./board-access.service";
import { IssueError } from "./issue-errors";
import type { RequestContext } from "./request-context";
import type { TicketFileService } from "./ticket-file.service";
import { TicketIdentityService } from "./ticket-identity.service";
import type { TicketRow, TicketState } from "./ticket-ports";

export interface ReadableTicket {
  ancestors: TicketPath[];
  progress: { total: number; done: number; canceled: number };
  row: TicketRow;
  databaseId: string;
  identity: TicketPath;
  state: TicketState;
  assigneeName: string | null;
  assigneeEffective: boolean;
}

export class TicketReadService {
  constructor(private readonly files: TicketFileService) {}

  async get(ctx: RequestContext, databaseId: string, target: { id: string } | { key: string }): Promise<ReadableTicket> {
    return this.files.read(ctx, databaseId, async (file, access) => {
      const index = new TicketIdentityService(file.identities, access.database.key).index();
      const identity = "id" in target ? index.byId.get(target.id) : index.byKey.get(target.key);
      if (!identity) throw new IssueError("TICKET_NOT_FOUND");
      const row = file.tickets.get(identity.id);
      if (!row) throw new IssueError("TICKET_NOT_FOUND");
      const state = file.tickets.states().find((s) => s.id === row.stateId);
      if (!state) throw new IssueError("ISSUE_DATABASE_STORAGE_CORRUPT");
      const assignee = row.assigneeMemberId
        ? (await this.files.members.members(ctx.organizationId, BOARD_ROLE_POLICY)).get(row.assigneeMemberId)
        : null;
      const ancestors: TicketPath[] = [];
      let parentId = identity.parentId;
      while (parentId) {
        const parent = index.byId.get(parentId)!;
        ancestors.unshift(parent);
        parentId = parent.parentId;
      }
      const progress = { total: 0, done: 0, canceled: 0 };
      if (identity.nextChild > 1) {
        for (const child of file.tickets.summaries()) {
          if (child.archivedAt || index.byId.get(child.id)?.parentId !== identity.id) continue;
          progress.total++;
          if (child.state === "done" || child.state === "canceled") progress[child.state]++;
        }
      }
      return { row, identity, databaseId, state, ancestors, progress, assigneeEffective: !!assignee?.writeCapable, assigneeName: assignee?.name ?? null };
    });
  }
}
