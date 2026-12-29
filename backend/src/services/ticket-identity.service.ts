import { TICKET_KEY_MAX, TICKET_LEVELS, TICKET_LIMIT } from "@filestor/shared/issues";
import { ticketPaths, type TicketIdentity, type TicketPath } from "@filestor/shared/ticket-tree";
import { IssueError } from "./issue-errors";

export interface TicketIdentityRepository {
  read(): { rows: TicketIdentity[]; nextRoot: number };
  insert(parentId: string | null, expected: number, ids: string[]): void;
}

/** Bound to one snapshot. Always rebuild inside the conditional write callback
 *  so a retry sees the competing writer's counters and parent IDs. */
export class TicketIdentityService {
  constructor(private readonly repo: TicketIdentityRepository, private readonly prefix: string) {}

  index() {
    const { rows, nextRoot } = this.repo.read();
    return { ...ticketPaths(this.prefix, rows, nextRoot), nextRoot };
  }

  allocate(parentId: string | null, count: number): TicketPath[] {
    const index = this.index();
    if (!Number.isInteger(count) || count < 1 || index.byId.size + count > TICKET_LIMIT) throw new IssueError("TICKET_LIMIT");
    const parent = parentId === null ? undefined : index.byId.get(parentId);
    if (parentId !== null && !parent) throw new IssueError("TICKET_NOT_FOUND");
    const first = parent?.nextChild ?? index.nextRoot;
    if (first + count - 1 > TICKET_LIMIT) throw new IssueError("TICKET_LIMIT");
    const batch = Array.from({ length: count }, (_, i) => {
      const number = first + i;
      const path = [...(parent?.path ?? []), number];
      const key = this.prefix + "-" + path.join(".");
      if (path.length > TICKET_LEVELS || key.length > TICKET_KEY_MAX) throw new IssueError("TICKET_DEPTH");
      return { parentId, number, id: crypto.randomUUID(), nextChild: 1, key, path };
    });
    this.repo.insert(parentId, first, batch.map(({ id }) => id));
    return batch;
  }
}
