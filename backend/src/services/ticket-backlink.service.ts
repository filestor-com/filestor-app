import { BOARD_PAGE_DEFAULT } from "@filestor/shared/boards";
import type { BoardAccessService } from "./board-access.service";
import { cursorId, decodeCursor, encodeCursor, filterDigest } from "./board-cursor";
import { BoardError } from "./board-errors";
import type { BoardReadRepository, BoardRecord } from "./board-ports";
import type { BoardTicketReads, TicketSource } from "./board-ticket-ports";
import type { RequestContext } from "./request-context";
import type { TicketReadService } from "./ticket-read.service";
import type { IssueDatabaseRecord } from "./issue-catalog-ports";
import type { IssueCatalogService } from "./issue-catalog.service";

const DETAIL_TIMEOUT = 8000;
const COUNT_TIMEOUT = 500;

async function bounded<T>(signal: AbortSignal, timeout: number, read: (expired: () => boolean) => Promise<T>) {
  if (signal.aborted) return null;
  const deadline = performance.now() + timeout;
  const expired = () => signal.aborted || performance.now() >= deadline;
  const stopped = Promise.withResolvers<null>();
  const stop = () => stopped.resolve(null);
  const timer = setTimeout(stop, timeout);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const result = await Promise.race([stopped.promise, read(expired)]);
    return expired() ? null : result;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

export class TicketBacklinkService {
  constructor(private readonly access: BoardAccessService, private readonly boards: Pick<BoardReadRepository, "findBoard">,
    private readonly links: BoardTicketReads, private readonly catalog: IssueCatalogService, private readonly tickets: TicketReadService) {}

  async counts(ctx: RequestContext, database: IssueDatabaseRecord, ids: string[], signal: AbortSignal) {
    const actor = this.access.actor(ctx);
    const id = database.pairedBoardId;
    if (!id || database.archivedAt || !ids.length) return new Map<string, number>();
    return bounded(signal, COUNT_TIMEOUT, async (expired) => {
      const board = await this.boards.findBoard(actor.organizationId, id, actor.scope);
      if (!board || board.archivedAt) return new Map<string, number>();
      if (expired()) return null;
      return this.links.counts(actor.organizationId, id, database.id, ids);
    });
  }

  async page(ctx: RequestContext, databaseId: string, ticketId: string, cursor: string | undefined, signal: AbortSignal) {
    const actor = this.access.actor(ctx);
    const { database } = await this.catalog.get(ctx, databaseId);
    const ticket = await this.tickets.get(ctx, databaseId, { id: ticketId });
    const items: { board: BoardRecord; source: TicketSource }[] = [];
    const empty = { items, nextCursor: null, incomplete: false };
    if (database.archivedAt || ticket.row.archivedAt || !database.pairedBoardId) return empty;
    const board = await this.boards.findBoard(actor.organizationId, database.pairedBoardId, actor.scope);
    if (!board || board.archivedAt) return empty;

    // Bind the cursor to the pair and stable issue ID across independent restores.
    const digest = filterDigest([actor.organizationId, actor.userId, databaseId, ticketId, board.id]);
    const position = decodeCursor(cursor, digest, 1);
    const rows = await bounded(signal, DETAIL_TIMEOUT, () => this.links.reverse(actor.organizationId, board.id, databaseId, [ticketId]));
    if (!rows || signal.aborted) return { ...empty, incomplete: true };
    const anchor = position ? cursorId(position[0]!) : null;
    const start = anchor ? rows.findIndex((row) => row.id === anchor) + 1 : 0;
    if (anchor && !start) throw new BoardError("BOARD_INVALID_CURSOR");
    const end = start + BOARD_PAGE_DEFAULT;
    for (const source of rows.slice(start, end)) items.push({ board, source });
    const nextCursor = end < rows.length ? encodeCursor([rows[end - 1]!.id], digest) : null;
    return { items, nextCursor, incomplete: false };
  }
}
