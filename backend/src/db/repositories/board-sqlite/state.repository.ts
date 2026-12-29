// A board's states and layout over its SQLite database
// (docs/design/board-custom-states.md § Storage): the board_state table and
// board_meta's `layout_rev` (schema v13). Reads don't migrate, so a file no
// write has upgraded to v13 yet reads as v13 seeds it: one state per
// category, whose ID is the category code and whose name is its label, in
// category order, with `layout_rev` 1. board_meta's `default_view` holds the
// default view as JSON once a manager sets one (a key/value row, so no
// schema change).
import type { Database } from "bun:sqlite";
import { BOARD_STATE_CODES, BOARD_STATE_LABELS, type BoardStateCode } from "@filestor/shared/boards";
import type { BoardDatabase } from "../../../services/board-store-ports";
import type { BoardDefaultViewRecord, BoardLayoutRecord, BoardStateRecord, BoardStateRepository } from "../../../services/board-state-ports";

/** Whether the file has board states (schema v13 or later). */
export function hasBoardStates(db: Database): boolean {
  return db.query("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'board_state'").get() != null;
}

/** SQL for an issue's state ID. Before v13 it is the seeded state of the
 *  issue's category, whose ID is the category code. */
export function stateIdColumn(db: Database): string {
  return hasBoardStates(db) ? "board_issue.state_id" : "board_issue.state";
}

const SEEDED: readonly BoardStateRecord[] = BOARD_STATE_CODES.map((code, position) => ({ id: code, name: BOARD_STATE_LABELS[code], category: code, position }));

export class SqliteBoardStateRepository implements BoardStateRepository {
  private readonly db: Database;

  constructor(db: BoardDatabase, private readonly scope: { organizationId: string; boardId: string }) {
    this.db = db as unknown as Database;
  }

  private check(organizationId: string, boardId: string): void {
    if (organizationId !== this.scope.organizationId || boardId !== this.scope.boardId) {
      throw new Error("Board database opened for another board");
    }
  }

  private states(): BoardStateRecord[] {
    if (!hasBoardStates(this.db)) return SEEDED.map((s) => ({ ...s }));
    const rows = this.db.query("SELECT id, name, category, position FROM board_state ORDER BY position, id").all() as
      Array<{ id: string; name: string; category: string; position: number | bigint }>;
    return rows.map((r) => ({ id: r.id, name: r.name, category: r.category as BoardStateCode, position: Number(r.position) }));
  }

  async listStates(organizationId: string, boardId: string): Promise<BoardStateRecord[]> {
    this.check(organizationId, boardId);
    return this.states();
  }

  async layoutRev(organizationId: string, boardId: string): Promise<bigint> {
    this.check(organizationId, boardId);
    return this.rev();
  }

  /** Writes run on a migrated file (v13 or later). */
  async saveStates(organizationId: string, boardId: string, states: readonly BoardStateRecord[]): Promise<void> {
    this.check(organizationId, boardId);
    // The category is set on insert only: a kept state keeps its own.
    const save = this.db.prepare(`INSERT INTO board_state (id, name, category, position) VALUES (?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, position = excluded.position`);
    for (const s of states) save.run(s.id, s.name, s.category, s.position);
  }

  async deleteStates(organizationId: string, boardId: string, ids: readonly string[]): Promise<void> {
    this.check(organizationId, boardId);
    // board_issue.state_id references the state, so one still holding an issue fails here.
    const remove = this.db.prepare("DELETE FROM board_state WHERE id = ?");
    for (const id of ids) remove.run(id);
  }

  async advanceLayoutRev(organizationId: string, boardId: string): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("UPDATE board_meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'layout_rev'");
  }

  async storedDefaultView(organizationId: string, boardId: string): Promise<unknown> {
    this.check(organizationId, boardId);
    return this.defaultView();
  }

  async saveDefaultView(organizationId: string, boardId: string, view: BoardDefaultViewRecord): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run(`INSERT INTO board_meta (key, value) VALUES ('default_view', ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [JSON.stringify(view)]);
  }

  /** board_meta's `default_view`, parsed; null when absent or not JSON. */
  private defaultView(): unknown {
    const row = this.db.query("SELECT value FROM board_meta WHERE key = 'default_view'").get() as { value: string } | null;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      return null;
    }
  }

  private rev(): bigint {
    return hasBoardStates(this.db)
      ? BigInt((this.db.query("SELECT value FROM board_meta WHERE key = 'layout_rev'").get() as { value: string }).value)
      : 1n;
  }

  /** The states in board order with their issue counts, archived included,
   *  `layout_rev` and the stored default view, from one read of the file. */
  async readLayout(organizationId: string, boardId: string): Promise<BoardLayoutRecord> {
    this.check(organizationId, boardId);
    const counts = new Map((this.db.query(`SELECT ${stateIdColumn(this.db)} AS state_id, count(*) AS n FROM board_issue GROUP BY 1`).all() as
      Array<{ state_id: string; n: number | bigint }>).map((r) => [r.state_id, Number(r.n)]));
    return { rev: this.rev(), states: this.states().map((s) => ({ ...s, issueCount: counts.get(s.id) ?? 0 })), storedDefaultView: this.defaultView() };
  }
}
