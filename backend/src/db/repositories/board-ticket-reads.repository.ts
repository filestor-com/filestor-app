import type { BoardTicketReads } from "../../services/board-ticket-ports";
import type { BoardStorageRoute } from "./board-storage-route";
import { SqliteBoardTickets } from "./board-sqlite/ticket-links.repository";

export class StorageRoutedTicketLinks implements BoardTicketReads {
  constructor(private readonly route: BoardStorageRoute) {}

  forward(organizationId: string, boardId: string, issueIds: readonly string[]) {
    return this.route.read({ organizationId, boardId }, async (db) => new SqliteBoardTickets(db).forward(issueIds));
  }

  counts(organizationId: string, boardId: string, databaseId: string, ticketIds: readonly string[]) {
    return this.route.read({ organizationId, boardId }, async (db) => new SqliteBoardTickets(db).counts(databaseId, ticketIds));
  }

  reverse(organizationId: string, boardId: string, databaseId: string, ticketIds: readonly string[]) {
    return this.route.read({ organizationId, boardId }, async (db) => new SqliteBoardTickets(db).reverse(databaseId, ticketIds));
  }
}
