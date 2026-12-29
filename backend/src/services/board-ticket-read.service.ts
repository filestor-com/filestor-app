import { BOARD_PAGE_MAX } from "@filestor/shared/boards";
import type { BoardAccessService } from "./board-access.service";
import { BoardError } from "./board-errors";
import type { BoardTicketReads } from "./board-ticket-ports";
import type { RequestContext } from "./request-context";
import { referenceKey, type TicketTargetService } from "./ticket-target.service";

export class BoardTicketReadService {
  constructor(private readonly access: BoardAccessService, private readonly links: BoardTicketReads,
    private readonly targets: TicketTargetService) {}

  async read(ctx: RequestContext, boardId: string, ids: string[], single: boolean) {
    if (ids.length > BOARD_PAGE_MAX || ids.some((id) => !id || id.length > 128)) throw new BoardError("BOARD_INVALID_QUERY");
    const { board } = await this.access.readableBoard(ctx, boardId);
    const sets = await this.links.forward(ctx.organizationId, boardId, ids);
    if (single && !sets.length) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    const visible = sets.map((row) => ({ ...row, targets: board.archivedAt || row.archived ? [] : row.targets }));
    const { active, incomplete } = await this.targets.resolve(ctx, boardId, visible.flatMap((row) => row.targets), false);
    return {
      incomplete,
      items: visible.map((row) => ({
        id: row.id, rev: row.rev, targets: row.targets.flatMap((ref) => active.get(referenceKey(ref)) ?? []),
      })),
    };
  }
}
