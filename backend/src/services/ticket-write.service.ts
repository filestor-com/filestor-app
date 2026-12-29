import type { CreateTicketInput, EditTicketInput, TicketField, TicketRevisions } from "@filestor/shared/issues";
import { AUDIT_ACTIONS } from "./audit.service";
import { IssueError } from "./issue-errors";
import { lastWork, recordTicketActivity } from "./ticket-activity";
import { ticketFields, validateTicket } from "./ticket-fields";
import type { TicketFileService, TicketTransaction } from "./ticket-file.service";
import type { TicketReadService } from "./ticket-read.service";
import { TicketIdentityService } from "./ticket-identity.service";
import type { TicketCommand, TicketRow } from "./ticket-ports";

function checkExpected(row: TicketRow, changes: (keyof TicketRevisions)[], expected: Partial<TicketRevisions>) {
  const fields: Record<string, { revision: string; value: unknown }> = {};
  for (const field of changes) {
    if (!/^[1-9]\d{0,18}$/.test(expected[field] ?? "")) throw new IssueError("TICKET_INPUT");
    if (row.revisions[field] !== expected[field]) {
      fields[field] = { revision: row.revisions[field], value: field === "archive" ? row.archivedAt : row[field] };
    }
  }
  if (Object.keys(fields).length) throw new IssueError("TICKET_FIELD_CONFLICT", { fields });
}

export function requireTicket(tx: TicketTransaction, id: string, includeArchived = false) {
  const row = tx.tickets.get(id);
  if (!row) throw new IssueError("TICKET_NOT_FOUND");
  if (!includeArchived && row.archivedAt) throw new IssueError("TICKET_ARCHIVED");
  return row;
}

export class TicketWriteService {
  constructor(private readonly files: TicketFileService, private readonly reads: TicketReadService, private readonly now: () => Date = () => new Date()) {}

  private async finish(command: TicketCommand, outcome: { ids: Record<string, string>; replayed: boolean }) {
    const id = outcome.ids.ticketId;
    if (!id) throw new IssueError("TICKET_NOT_FOUND");
    return { ticket: await this.reads.get(command.ctx, command.databaseId, { id }), replayed: outcome.replayed };
  }

  /** The same transaction is used by manual creation and suggestion acceptance. */
  async insert(tx: TicketTransaction, command: TicketCommand, parentId: string | null, inputs: CreateTicketInput[]) {
    if (parentId !== null) requireTicket(tx, parentId);
    const states = tx.tickets.states();
    const todo = states.find((state) => state.category === "todo")!;
    const entries = inputs.map((input) => validateTicket({
      title: input.title, description: input.description ?? "", type: input.type ?? "task", labels: input.labels ?? [],
      priority: input.priority ?? 0, stateId: input.stateId ?? todo.id, assigneeMemberId: input.assigneeMemberId ?? null,
      dueDate: input.dueDate ?? null,
    }, states));
    for (const assignee of new Set(entries.map((entry) => entry.assigneeMemberId))) {
      await this.files.assertAssignable(command.ctx, assignee);
    }
    const identities = new TicketIdentityService(tx.identities, tx.access.database.key).allocate(parentId, entries.length);
    const at = this.now().toISOString();
    for (const [i, entry] of entries.entries()) {
      const id = identities[i]!.id;
      tx.tickets.insert({
        ...entry, id, archivedAt: null, updatedAt: at, createdAt: at, humanStateChangedAt: at, lastWork: lastWork(command, at),
        revisions: { title: "1", description: "1", type: "1", priority: "1", stateId: "1", assigneeMemberId: "1", labels: "1", dueDate: "1", archive: "1" },
      });
      await recordTicketActivity(tx, command, id, AUDIT_ACTIONS.TicketCreate, [], at);
    }
    return identities.map(({ id }) => id);
  }

  async create(command: TicketCommand, input: CreateTicketInput) {
    const result = await this.files.write(command, AUDIT_ACTIONS.TicketCreate, input, async (tx) => {
      const [id] = await this.insert(tx, command, input.parentId ?? null, [input]);
      return { ticketId: id! };
    });
    return this.finish(command, result);
  }

  async edit(command: TicketCommand, ticketId: string, input: EditTicketInput) {
    const supplied = Object.keys(input.fields) as TicketField[];
    if (!supplied.length || supplied.some((field) => !ticketFields.includes(field))) throw new IssueError("TICKET_INPUT");
    const result = await this.files.write(command, AUDIT_ACTIONS.TicketUpdate, { ticketId, input }, async (tx) => {
      const row = requireTicket(tx, ticketId);
      checkExpected(row, supplied, input.expected);
      const next = validateTicket({ ...row, ...input.fields }, tx.tickets.states());
      const changes = supplied.filter((field) => JSON.stringify(next[field]) !== JSON.stringify(row[field]));
      if (supplied.includes("assigneeMemberId")) await this.files.assertAssignable(command.ctx, next.assigneeMemberId);
      if (changes.length) {
        const at = this.now().toISOString();
        for (const field of changes) row.revisions[field] = String(BigInt(row.revisions[field]) + 1n);
        tx.tickets.save({
          ...row, ...next, updatedAt: at, lastWork: lastWork(command, at),
          humanStateChangedAt: changes.includes("stateId") ? at : row.humanStateChangedAt,
        });
        await recordTicketActivity(tx, command, ticketId, AUDIT_ACTIONS.TicketUpdate, changes, at);
      }
      return { ticketId };
    });
    return this.finish(command, result);
  }

  async archive(command: TicketCommand, ticketId: string, archived: boolean, expectedArchiveRev: string) {
    const operation = archived ? AUDIT_ACTIONS.TicketArchive : AUDIT_ACTIONS.TicketRestore;
    if (!/^[1-9]\d{0,18}$/.test(expectedArchiveRev)) throw new IssueError("TICKET_INPUT");
    const result = await this.files.write(command, operation, { ticketId, expectedArchiveRev }, async (tx) => {
      const row = requireTicket(tx, ticketId, true);
      if ((row.archivedAt !== null) !== archived) {
        checkExpected(row, ["archive"], { archive: expectedArchiveRev });
        const at = this.now().toISOString();
        row.revisions.archive = String(BigInt(row.revisions.archive) + 1n);
        tx.tickets.save({ ...row, updatedAt: at, archivedAt: archived ? at : null, lastWork: lastWork(command, at) });
        await recordTicketActivity(tx, command, ticketId, operation, ["archive"], at);
      }
      return { ticketId };
    });
    return this.finish(command, result);
  }
}
