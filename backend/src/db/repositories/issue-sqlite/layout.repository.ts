import type { Database } from "bun:sqlite";
import type { IssueDatabase } from "../../../services/issue-store-ports";
import type { TicketLayoutRepository, TicketState } from "../../../services/ticket-ports";

export class SqliteTicketLayout implements TicketLayoutRepository {
  private readonly db: Database;
  private readonly version: bigint;

  constructor(handle: IssueDatabase) {
    this.db = handle as unknown as Database;
    this.version = (this.db.query("PRAGMA user_version").get() as { user_version: bigint }).user_version;
  }

  revision() {
    return (this.db.query("SELECT layout_rev FROM issue_meta").get() as { layout_rev: bigint }).layout_rev;
  }

  defaults() {
    if (this.version < 6n) return [];
    return (this.db.query("SELECT id FROM issue_default_state ORDER BY id").all() as { id: string }[]).map((row) => row.id);
  }

  counts() {
    const totals = new Map<string, { active: number; archived: number }>();
    if (this.version < 4n) return totals;
    const rows = this.db.query(`SELECT state_id, count(*) - count(archived_at) AS active, count(archived_at) AS archived
      FROM ticket GROUP BY state_id`).all() as { state_id: string; active: bigint; archived: bigint }[];
    for (const row of rows) totals.set(row.state_id, { active: Number(row.active), archived: Number(row.archived) });
    return totals;
  }

  arrange(states: TicketState[]) {
    // Free every position before upserting a reordered layout.
    this.db.run("UPDATE issue_state SET position = position + 100");
    for (const [position, state] of states.entries()) {
      this.db.run(`INSERT INTO issue_state VALUES (?, ?, ?, ?) ON CONFLICT(id)
        DO UPDATE SET name = excluded.name, position = excluded.position`,
      [state.id, state.name, state.category, position]);
    }
  }

  move(from: string, to: TicketState, at: string) {
    const rows = this.db.query(`UPDATE ticket SET state = ?, state_id = ?, state_rev = state_rev + 1,
      updated_at = ?, human_state_changed_at = ? WHERE state_id = ? RETURNING id`)
      .all(to.category, to.id, at, at, from) as { id: string }[];
    return rows.map((row) => row.id);
  }

  finish(removed: string[], defaults?: string[]) {
    for (const id of removed) {
      this.db.run("DELETE FROM issue_default_state WHERE id = ?", [id]);
      this.db.run("DELETE FROM issue_state WHERE id = ?", [id]);
    }
    if (defaults) {
      this.db.run("DELETE FROM issue_default_state");
      for (const id of new Set(defaults)) this.db.run("INSERT INTO issue_default_state VALUES (?)", [id]);
    }
    this.db.run("UPDATE issue_meta SET layout_rev = layout_rev + 1");
  }
}
