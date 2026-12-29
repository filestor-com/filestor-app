import type { Database } from "bun:sqlite";
import type { TicketSuggestion } from "@filestor/shared/issues";
import type { IssueDatabase } from "../../../services/issue-store-ports";
import type { TicketSuggestions } from "../../../services/ticket-ports";

export class SqliteTicketSuggestions implements TicketSuggestions {
  private readonly db: Database;
  constructor(handle: IssueDatabase) { this.db = handle as unknown as Database; }

  get(ticketId: string, proposalId: string) {
    if ((this.db.query("PRAGMA user_version").get() as { user_version: bigint }).user_version < 7n) return null;
    const row = this.db.query("SELECT id, CAST(rev AS TEXT) AS rev FROM ticket_proposal WHERE ticket_id=? AND id=?")
      .get(ticketId, proposalId) as { id: string; rev: string } | null;
    if (!row) return null;
    const items = this.db.query("SELECT id, title, child_id AS childId FROM ticket_suggestion WHERE proposal_id=? ORDER BY position")
      .all(proposalId) as TicketSuggestion[];
    return { ...row, items };
  }

  insert(ticketId: string, proposalId: string, titles: string[]) {
    this.db.run("INSERT INTO ticket_proposal (id, ticket_id) VALUES (?,?)", [proposalId, ticketId]);
    const insert = this.db.query("INSERT INTO ticket_suggestion (id, proposal_id, position, title) VALUES (?,?,?,?)");
    titles.forEach((title, index) => insert.run(crypto.randomUUID(), proposalId, index, title));
  }

  accept(proposalId: string, expectedRev: string, children: { id: string; childId: string }[]) {
    const result = this.db.query("UPDATE ticket_proposal SET rev=rev+1 WHERE id=? AND rev=?").run(proposalId, BigInt(expectedRev));
    if (!result.changes) throw new Error("Proposal revision changed inside transaction");
    const consume = this.db.query("UPDATE ticket_suggestion SET child_id=? WHERE proposal_id=? AND id=? AND child_id IS NULL");
    for (const { id, childId } of children) {
      if (!consume.run(childId, proposalId, id).changes) throw new Error("Suggestion already consumed");
    }
  }
}
