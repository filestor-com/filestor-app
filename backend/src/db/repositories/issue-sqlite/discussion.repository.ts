import type { Database } from "bun:sqlite";
import type { IssueDatabase } from "../../../services/issue-store-ports";
import type { TicketActivity, TicketCommentRecord, TicketDiscussion } from "../../../services/ticket-ports";

export class SqliteTicketDiscussion implements TicketDiscussion {
  private readonly db: Database;
  private readonly hasComments: boolean;

  constructor(handle: IssueDatabase) {
    this.db = handle as unknown as Database;
    this.hasComments = (this.db.query("PRAGMA user_version").get() as { user_version: bigint }).user_version >= 5n;
  }

  count(ticketId: string) {
    const row = this.db.query("SELECT count(*) AS n FROM ticket_comment WHERE ticket_id = ?").get(ticketId) as { n: bigint };
    return Number(row.n);
  }

  get(ticketId: string, id: string) {
    if (!this.hasComments) return null;
    const row = this.db.query(`SELECT id, ticket_id AS ticketId, author, body, CAST(body_rev AS TEXT) AS bodyRev,
      edited_at AS editedAt, redacted_at AS redactedAt FROM ticket_comment WHERE ticket_id = ? AND id = ?`)
      .get(ticketId, id) as TicketCommentRecord | null;
    return row;
  }

  save(row: TicketCommentRecord) {
    this.db.run(`INSERT INTO ticket_comment (id, ticket_id, author, body, edited_at, redacted_at, body_rev)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body, edited_at = excluded.edited_at,
      redacted_at = excluded.redacted_at, body_rev = excluded.body_rev WHERE ticket_id = excluded.ticket_id`,
    [row.id, row.ticketId, row.author, row.body, row.editedAt, row.redactedAt, BigInt(row.bodyRev)]);
  }

  page(ticketId: string, before: string[] | null, limit: number) {
    const rows = this.db.query(`SELECT id, ticket_id AS ticketId, actor_user_id AS actorUserId, action,
      fields AS changes, origin, client_label AS clientLabel, created_at AS createdAt FROM ticket_activity
      WHERE ticket_id = ? ${before ? "AND (created_at, id) < (?, ?)" : ""} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(ticketId, ...(before ?? []), limit) as Array<Omit<TicketActivity, "fields"> & { changes: string }>;
    return rows.map(({ changes, ...event }) => ({ ...event, fields: JSON.parse(changes) })) as TicketActivity[];
  }
}
