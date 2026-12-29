import type { Database } from "bun:sqlite";
import type { BoardDatabase } from "../../../services/board-store-ports";
import type { BoardTicketRepository, BoardTicketSet, TicketSource, TicketTarget } from "../../../services/board-ticket-ports";

export class SqliteBoardTickets implements BoardTicketRepository {
  private readonly db: Database;
  constructor(handle: BoardDatabase) {
    this.db = handle as unknown as Database;
  }

  private upgraded() {
    return !!this.db.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='board_ticket_link'").get();
  }

  forward(issueIds: readonly string[]) {
    const upgraded = this.upgraded();
    if (!upgraded && !this.db.query("SELECT 1 FROM sqlite_schema WHERE name='board_issue'").get()) return [];
    const ids = JSON.stringify(issueIds);
    const issues = this.db.query(`SELECT id, archived_at, ${upgraded ? "ticket_links_rev" : "1"} AS rev
      FROM board_issue WHERE id IN (SELECT value FROM json_each(?))`).all(ids) as { id: string; archived_at: string | null; rev: bigint }[];
    const result = new Map<string, BoardTicketSet>();
    for (const row of issues) result.set(row.id, { id: row.id, archived: row.archived_at !== null, rev: BigInt(row.rev), targets: [] });
    if (upgraded) {
      const links = this.db.query(`SELECT issue_id, database_id, ticket_id FROM board_ticket_link
        WHERE issue_id IN (SELECT value FROM json_each(?)) ORDER BY issue_id, database_id, ticket_id`).all(ids) as
        { issue_id: string; database_id: string; ticket_id: string }[];
      for (const row of links) result.get(row.issue_id)?.targets.push({ databaseId: row.database_id, ticketId: row.ticket_id });
    }
    return [...result.values()];
  }

  counts(databaseId: string, ticketIds: readonly string[]) {
    const result = new Map<string, number>();
    if (!this.upgraded()) return result;
    const rows = this.db.query(`SELECT link.ticket_id AS ticketId, count(*) AS total
      FROM board_ticket_link link JOIN board_issue i ON i.id = link.issue_id
      WHERE link.database_id = ? AND link.ticket_id IN (SELECT value FROM json_each(?)) AND i.archived_at IS NULL
      GROUP BY link.ticket_id`).all(databaseId, JSON.stringify(ticketIds)) as { ticketId: string; total: number | bigint }[];
    for (const row of rows) result.set(row.ticketId, Number(row.total));
    return result;
  }

  reverse(databaseId: string, ticketIds: readonly string[]) {
    if (!this.upgraded()) return [];
    const rows = this.db.query(`SELECT link.ticket_id AS ticketId, i.id, i.title, i.number, i.state, s.name AS stateName
      FROM board_ticket_link link JOIN board_issue i ON i.id = link.issue_id JOIN board_state s ON s.id = i.state_id
      WHERE link.database_id = ? AND link.ticket_id IN (SELECT value FROM json_each(?)) AND i.archived_at IS NULL
      ORDER BY i.number, link.ticket_id`).all(databaseId, JSON.stringify(ticketIds)) as (TicketSource & { ticketId: string })[];
    return rows.map((row) => ({ ...row, number: BigInt(row.number) }));
  }

  apply(issueId: string, rev: bigint, add: TicketTarget[], remove: TicketTarget[]) {
    // The enclosing Board write owns rollback for this revision and all rows.
    const result = this.db.query(`UPDATE board_issue SET ticket_links_rev=ticket_links_rev+1
      WHERE id=? AND ticket_links_rev=? AND archived_at IS NULL`).run(issueId, rev);
    if (!result.changes) throw new Error("Ticket link revision changed inside a board write");
    const drop = this.db.query("DELETE FROM board_ticket_link WHERE issue_id=? AND database_id=? AND ticket_id=?");
    const insert = this.db.query("INSERT INTO board_ticket_link (issue_id, database_id, ticket_id) VALUES (?, ?, ?)");
    for (const row of remove) drop.run(issueId, row.databaseId, row.ticketId);
    for (const row of add) insert.run(issueId, row.databaseId, row.ticketId);
  }
}
