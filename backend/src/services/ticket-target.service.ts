import type { TicketReference } from "@filestor/shared/issues";
import type { IssueCatalogReads } from "./issue-catalog-ports";
import type { RequestContext } from "./request-context";
import { IssueError } from "./issue-errors";
import type { TicketFileService } from "./ticket-file.service";
import { TicketIdentityService } from "./ticket-identity.service";

export interface ActiveTarget extends TicketReference {
  databaseName: string;
  title: string;
  key: string;
  stateName: string;
}

export function referenceKey(row: TicketReference) {
  return JSON.stringify([row.databaseId, row.ticketId]);
}

export class TicketTargetService {
  constructor(private readonly files: TicketFileService,
    private readonly catalog: Pick<IssueCatalogReads, "pairedDatabase">) {}

  /** Scope IDs to the current workspace before opening each distinct file.
   * A write needs every named target. Reads suppress dormant references. */
  async resolve(ctx: RequestContext, boardId: string, refs: TicketReference[], strict: false | { remove: TicketReference[] }) {
    const removals = new Set(strict ? strict.remove.map(referenceKey) : []);
    const databaseId = refs.length ? await this.catalog.pairedDatabase(ctx.organizationId, boardId) : null;
    if (strict && refs.some((ref) => ref.databaseId !== databaseId)) throw new IssueError("TICKET_NOT_FOUND");
    const active = new Map<string, ActiveTarget>();
    if (!databaseId) return { active, incomplete: false };
    const ids = new Set(refs.filter(r => r.databaseId === databaseId).map(r => r.ticketId));
    if (!ids.size) return { active, incomplete: false };
    try {
      const items = await this.files.read(ctx, databaseId, (file, access) => {
        if (access.database.pairedBoardId !== boardId) throw new IssueError("TICKET_NOT_FOUND");
        if (!strict && access.database.archivedAt) return [];
        const paths = new TicketIdentityService(file.identities, access.database.key).index();
        const names = new Map(file.tickets.states().map((s) => [s.id, s.name]));
        const result: ActiveTarget[] = [];
        for (const ticketId of ids) {
          const ticket = file.tickets.get(ticketId), path = paths.byId.get(ticketId);
          if (!ticket || !path) {
            if (strict) throw new IssueError("TICKET_NOT_FOUND");
            continue;
          }
          // Removal writes only the active Board. Require live read access
          // and verified identity, but allow the ticket to remain archived.
          if (removals.has(referenceKey({ databaseId, ticketId }))) continue;
          if (strict && access.database.archivedAt) throw new IssueError("ISSUE_DATABASE_ARCHIVED");
          if (ticket.archivedAt) {
            if (strict) throw new IssueError("TICKET_ARCHIVED");
            continue;
          }
          const stateName = names.get(ticket.stateId);
          if (!stateName) throw new IssueError("ISSUE_DATABASE_STORAGE_CORRUPT");
          result.push({ databaseId, ticketId, databaseName: access.database.name, key: path.key, title: ticket.title, stateName });
        }
        return result;
      });
      for (const item of items) active.set(referenceKey(item), item);
    } catch (error) {
      if (!(error instanceof IssueError)) throw error;
      if (error.code === "ISSUE_DATABASE_NOT_FOUND" || error.code === "TICKET_NOT_FOUND") {
        if (strict) throw new IssueError("TICKET_NOT_FOUND");
        return { active, incomplete: false };
      }
      if (strict || !error.code.startsWith("ISSUE_DATABASE_STORAGE_")) throw error;
      return { active, incomplete: true };
    }
    return { active, incomplete: false };
  }
}
