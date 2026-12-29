import type { BoardBacklinks, TicketLinks } from "@filestor/shared/issues";
import type { BoardTicketReadService } from "../../services/board-ticket-read.service";
import type { TicketBacklinkService } from "../../services/ticket-backlink.service";

export function toBoardTicketRead(page: Awaited<ReturnType<BoardTicketReadService["read"]>>): TicketLinks[] {
  return page.items.map((row) => ({
    issueId: row.id, rev: String(row.rev), items: row.targets, incomplete: page.incomplete,
  }));
}

export function toTicketBacklink(page: Awaited<ReturnType<TicketBacklinkService["page"]>>): BoardBacklinks {
  return {
    nextCursor: page.nextCursor, incomplete: page.incomplete,
    items: page.items.map(({ board, source }) => ({
      boardId: board.id, boardName: board.name, issueId: source.id, key: board.key + "-" + source.number,
      title: source.title, stateName: source.stateName,
    })),
  };
}
