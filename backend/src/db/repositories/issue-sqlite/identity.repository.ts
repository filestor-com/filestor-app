import type { Database } from "bun:sqlite";
import { TICKET_LIMIT } from "@filestor/shared/issues";
import type { TicketIdentity } from "@filestor/shared/ticket-tree";
import type { IssueDatabase } from "../../../services/issue-store-ports";
import type { TicketIdentityRepository } from "../../../services/ticket-identity.service";

export function readIdentities(db: Database): TicketIdentity[] {
  if ((db.query("PRAGMA user_version").get() as { user_version: bigint }).user_version < 3n) return [];
  const rows = db.query("SELECT id, parent_id, number, next_child FROM ticket_identity LIMIT ?").all(TICKET_LIMIT + 1) as
    Array<{ id: string; parent_id: string | null; number: bigint; next_child: bigint }>;
  return rows.map((row) => ({
    id: row.id, parentId: row.parent_id, number: Number(row.number), nextChild: Number(row.next_child),
  }));
}

export class SqliteTicketIdentities implements TicketIdentityRepository {
  private readonly db: Database;

  constructor(handle: IssueDatabase) {
    this.db = handle as unknown as Database;
  }

  read() {
    const meta = this.db.query("SELECT next_number FROM issue_meta").get() as { next_number: bigint };
    return { rows: readIdentities(this.db), nextRoot: Number(meta.next_number) };
  }

  insert(parentId: string | null, expected: number, ids: string[]) {
    const held = parentId === null
      ? this.db.run("UPDATE issue_meta SET next_number = next_number + ? WHERE singleton = 1 AND next_number = ?", [ids.length, expected])
      : this.db.run("UPDATE ticket_identity SET next_child = next_child + ? WHERE id = ? AND next_child = ?", [ids.length, parentId, expected]);
    if (Number(held.changes) !== 1) throw new Error("Stale ticket counter");
    for (const [offset, id] of ids.entries()) {
      this.db.run("INSERT INTO ticket_identity (id, parent_id, number) VALUES (?, ?, ?)", [id, parentId, expected + offset]);
    }
  }
}
