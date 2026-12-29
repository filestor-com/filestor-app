import type { Database } from "bun:sqlite";
import type { IssueDatabase } from "../../../services/issue-store-ports";
import type { TicketActivity, TicketRepository, TicketRow, TicketState, TicketSummary } from "../../../services/ticket-ports";

type Raw = Record<string, string | bigint | null>;

function fromRow(r: Raw): TicketRow {
  const rev = (key: string) => String(r[key + "_rev"]);
  return {
    id: String(r.id), title: String(r.title), description: String(r.description), type: r.type as TicketRow["type"],
    stateId: String(r.state_id), state: r.state as TicketRow["state"], priority: Number(r.priority) as TicketRow["priority"],
    assigneeMemberId: r.assignee as string | null, dueDate: r.due_date as string | null, labels: JSON.parse(String(r.labels)),
    archivedAt: r.archived_at as string | null, createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    humanStateChangedAt: String(r.human_state_changed_at),
    lastWork: { userId: String(r.last_work_user), origin: r.last_work_origin as "session" | "token",
      clientLabel: r.last_work_client as string | null, at: String(r.last_work_at) },
    revisions: { title: rev("title"), description: rev("description"), type: rev("type"), stateId: rev("state"),
      priority: rev("priority"), assigneeMemberId: rev("assignee"), dueDate: rev("due"), labels: rev("labels"), archive: rev("archive") },
  };
}

function values(row: TicketRow) {
  const r = row.revisions;
  return {
    title: row.title, description: row.description, type: row.type, state_id: row.stateId, state: row.state,
    priority: row.priority, assignee: row.assigneeMemberId, due_date: row.dueDate, labels: JSON.stringify(row.labels),
    archived_at: row.archivedAt, updated_at: row.updatedAt, human_state_changed_at: row.humanStateChangedAt,
    last_work_user: row.lastWork.userId, last_work_at: row.lastWork.at,
    last_work_origin: row.lastWork.origin, last_work_client: row.lastWork.clientLabel,
    title_rev: BigInt(r.title), description_rev: BigInt(r.description), type_rev: BigInt(r.type),
    state_rev: BigInt(r.stateId), priority_rev: BigInt(r.priority), assignee_rev: BigInt(r.assigneeMemberId),
    due_rev: BigInt(r.dueDate), labels_rev: BigInt(r.labels), archive_rev: BigInt(r.archive),
  };
}

export class SqliteTickets implements TicketRepository {
  private readonly db: Database;
  private readonly hasTickets: boolean;

  constructor(handle: IssueDatabase) {
    this.db = handle as unknown as Database;
    this.hasTickets = (this.db.query("PRAGMA user_version").get() as { user_version: bigint }).user_version >= 4n;
  }

  summaries(): TicketSummary[] {
    if (!this.hasTickets) return [];
    const rows = this.db.query(`SELECT id, updated_at AS updatedAt, title, type, state_id AS stateId, state, priority,
      assignee AS assigneeMemberId, archived_at AS archivedAt FROM ticket`).all() as (Omit<TicketSummary, "priority"> & { priority: bigint })[];
    return rows.map((row) => ({ ...row, priority: Number(row.priority) as TicketSummary["priority"] }));
  }

  states() {
    return this.db.query("SELECT id, name, category FROM issue_state ORDER BY position").all() as TicketState[];
  }

  get(id: string) {
    if (!this.hasTickets) return null;
    const row = this.db.query("SELECT * FROM ticket WHERE id = ?").get(id) as Raw | null;
    return row && fromRow(row);
  }

  insert(row: TicketRow) {
    const params = { id: row.id, created_at: row.createdAt, ...values(row) };
    const columns = Object.keys(params);
    this.db.run(`INSERT INTO ticket (${columns.join()}) VALUES (${columns.map(() => "?").join()})`, Object.values(params));
  }

  save(row: TicketRow) {
    const params = values(row);
    this.db.run(`UPDATE ticket SET ${Object.keys(params).map((key) => key + " = ?").join()} WHERE id = ?`, [...Object.values(params), row.id]);
  }

  record(activity: TicketActivity) {
    this.db.run("INSERT INTO ticket_activity VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
      activity.id, activity.ticketId, activity.action, JSON.stringify(activity.fields),
      activity.actorUserId, activity.origin, activity.clientLabel, activity.createdAt,
    ]);
  }
}
