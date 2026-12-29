import { BOARD_TITLE_MAX } from "@filestor/shared/boards";
import { TICKET_PAGE_MAX, type AcceptSuggestions } from "@filestor/shared/issues";
import { AUDIT_ACTIONS } from "./audit.service";
import { IssueError } from "./issue-errors";
import { lastWork, recordTicketActivity } from "./ticket-activity";
import type { TicketFileService } from "./ticket-file.service";
import type { TicketCommand } from "./ticket-ports";
import { requireTicket, type TicketWriteService } from "./ticket-write.service";

export class TicketSuggestionService {
  constructor(private readonly files: TicketFileService, private readonly writes: TicketWriteService,
    private readonly now: () => Date = () => new Date()) {}

  propose(command: TicketCommand, ticketId: string, titles: string[]) {
    const action = AUDIT_ACTIONS.TicketPropose;
    if (!titles.length || titles.length > TICKET_PAGE_MAX || titles.some((t) =>
      !t.trim() || t.trim().length > BOARD_TITLE_MAX || /[\r\n\0]/.test(t))) throw new IssueError("TICKET_INPUT");
    return this.files.write(command, action, { ticketId, titles }, async (tx) => {
      const parent = requireTicket(tx, ticketId);
      const at = this.now().toISOString();
      const proposalId = await recordTicketActivity(tx, command, ticketId, action, [], at);
      tx.suggestions.insert(ticketId, proposalId, titles.map((t) => t.trim()));
      tx.tickets.save({ ...parent, updatedAt: at, lastWork: lastWork(command, at) });
      return { proposalId };
    });
  }

  accept(command: TicketCommand, ticketId: string, proposalId: string, input: AcceptSuggestions) {
    const action = AUDIT_ACTIONS.TicketAccept;
    const selected = new Set(input.suggestionIds);
    if (!selected.size || selected.size > TICKET_PAGE_MAX || selected.size !== input.suggestionIds.length ||
        !/^[1-9]\d{0,18}$/.test(input.expectedRev)) throw new IssueError("TICKET_INPUT");
    return this.files.write(command, action, { ticketId, proposalId, input }, async (tx) => {
      const parent = requireTicket(tx, ticketId);
      const proposal = tx.suggestions.get(ticketId, proposalId);
      if (!proposal) throw new IssueError("TICKET_PROPOSAL_NOT_FOUND");
      const chosen = proposal.items.filter((item) => selected.has(item.id));
      if (chosen.length !== selected.size) throw new IssueError("TICKET_PROPOSAL_NOT_FOUND");
      if (proposal.rev !== input.expectedRev || chosen.some((item) => item.childId !== null)) {
        throw new IssueError("TICKET_PROPOSAL_CHANGED", { rev: proposal.rev });
      }
      const ids = await this.writes.insert(tx, command, ticketId, chosen.map(({ title }) => ({ title })));
      tx.suggestions.accept(proposalId, proposal.rev, chosen.map(({ id }, index) => ({ id, childId: ids[index]! })));
      const at = this.now().toISOString();
      await recordTicketActivity(tx, command, ticketId, action, [], at);
      tx.tickets.save({ ...parent, updatedAt: at, lastWork: lastWork(command, at) });
      return Object.fromEntries(chosen.map((item, index) => [item.id, ids[index]!]));
    });
  }
}
