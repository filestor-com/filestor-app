// Issue writes over one board's SQLite database (S1f-1,
// docs/design/board-storage-sqlite-r2.md section 15). Implements the same
// BoardIssueWriteRepository port as the Postgres adapter, inside the
// BoardStore transaction for the board:
// - the file holds one board, so organization and board IDs are checked
//   against it rather than filtered on;
// - the board has one writer (the store serializes it), so there are no row
//   locks; rank uniqueness is checked once the whole write has run, before
//   COMMIT (assertBoardInvariants), as Postgres defers it;
// - assignability is a Postgres fact, read through an injected port;
// - the external-content FTS5 index is kept in step here;
// - `state` (the category) and `state_id` are written together (schema v13,
//   docs/design/board-custom-states.md); writes always run on a migrated file.
import type { Database } from "bun:sqlite";
import type { BoardDatabase } from "../../../services/board-store-ports";
import type {
  BoardActivityAction, BoardIssuePatch, BoardIssueRecord, BoardIssueWriteRepository, BoardPriority,
  BoardRolePolicy, BoardStateCode, NewBoardIssue, SyncAttribution, WorkAttribution,
} from "../../../services/board-ports";
import { toWork } from "../board-work-columns";

type Row = Record<string, unknown>;

/** Postgres facts the board file cannot answer. */
export interface BoardIssueWriteFacts {
  isAssignable(organizationId: string, memberId: string, roles: BoardRolePolicy): Promise<boolean>;
  /** Whether the member still exists in the workspace (any role). */
  isMember(organizationId: string, memberId: string): Promise<boolean>;
}

const ISSUE_COLUMNS = `rowid AS row_id, id, number, title, description, state, state_id, priority, assignee_member_id, due_date, rank,
  title_rev, description_rev, state_rev, priority_rev, assignee_rev, due_date_rev, order_rev, archive_rev,
  archived_at, created_at, updated_at, state_changed_at, last_work_at, last_work_user_id, last_work_origin,
  last_work_client, open_question_comment_id`;

const big = (v: unknown): bigint => BigInt(v as number | bigint | string);

export class SqliteBoardIssueWriteRepository implements BoardIssueWriteRepository {
  private readonly db: Database;

  constructor(
    db: BoardDatabase,
    /** The organization and board this file belongs to. */
    private readonly scope: { organizationId: string; boardId: string },
    private readonly facts: BoardIssueWriteFacts,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = db as unknown as Database;
  }

  private check(organizationId: string, boardId: string): void {
    if (organizationId !== this.scope.organizationId || boardId !== this.scope.boardId) {
      throw new Error("Board database opened for another board");
    }
  }

  private stamp(): string {
    return this.now().toISOString();
  }

  private toIssue(r: Row): BoardIssueRecord {
    return {
      work: toWork(r),
      organizationId: this.scope.organizationId,
      boardId: this.scope.boardId,
      id: r.id as string,
      number: big(r.number),
      title: r.title as string,
      description: r.description as string,
      state: r.state as BoardStateCode,
      stateId: r.state_id as string,
      priority: Number(r.priority) as BoardPriority,
      assigneeMemberId: (r.assignee_member_id as string | null) ?? null,
      dueDate: (r.due_date as string | null) ?? null,
      rank: big(r.rank),
      revisions: {
        title: big(r.title_rev), description: big(r.description_rev), state: big(r.state_rev),
        priority: big(r.priority_rev), assignee: big(r.assignee_rev), dueDate: big(r.due_date_rev),
        order: big(r.order_rev), archive: big(r.archive_rev),
      },
      archivedAt: r.archived_at == null ? null : new Date(r.archived_at as string),
      createdAt: new Date(r.created_at as string),
      updatedAt: new Date(r.updated_at as string),
    };
  }

  private row(issueId: string): Row | null {
    return (this.db.query(`SELECT ${ISSUE_COLUMNS} FROM board_issue WHERE id = ?`).get(issueId) as Row | null) ?? null;
  }

  private ftsDelete(r: Row): void {
    this.db.run("INSERT INTO board_issue_fts (board_issue_fts, rowid, title, description) VALUES ('delete', ?, ?, ?)",
      [r.row_id as number, r.title as string, r.description as string]);
  }

  private ftsInsert(rowId: number, title: string, description: string): void {
    this.db.run("INSERT INTO board_issue_fts (rowid, title, description) VALUES (?, ?, ?)", [rowId, title, description]);
  }

  async countBoardIssues(organizationId: string, boardId: string): Promise<number> {
    this.check(organizationId, boardId);
    return Number((this.db.query("SELECT count(*) AS n FROM board_issue").get() as { n: bigint }).n);
  }

  /** D8: bucket boards have no workspace-wide issue limit, so a board file
   *  never counts other boards. The service skips the check for them. */
  async countWorkspaceIssues(_organizationId: string): Promise<number> {
    return 0;
  }

  async isAssignable(organizationId: string, memberId: string, roles: BoardRolePolicy): Promise<boolean> {
    return this.facts.isAssignable(organizationId, memberId, roles);
  }

  /** Reads the issue for a write. An assignee who is no longer a member of
   *  the workspace is cleared here, with the assignee revision bumped and
   *  updated_at set, as Postgres's trigger does on member deletion: the write
   *  then compares against the same effective revision a fresh read reports
   *  (section 15.6), and the cleanup is stored with it. */
  async lockIssue(organizationId: string, boardId: string, issueId: string): Promise<BoardIssueRecord | null> {
    this.check(organizationId, boardId);
    const r = this.row(issueId);
    if (!r) return null;
    const assignee = r.assignee_member_id as string | null;
    if (assignee !== null && !(await this.facts.isMember(organizationId, assignee))) {
      this.db.run("UPDATE board_issue SET assignee_member_id = NULL, assignee_rev = assignee_rev + 1, updated_at = ? WHERE id = ?", [this.stamp(), issueId]);
      return this.toIssue(this.row(issueId)!);
    }
    return this.toIssue(r);
  }

  async patchIssue(organizationId: string, boardId: string, issueId: string, patch: BoardIssuePatch): Promise<void> {
    this.check(organizationId, boardId);
    const before = this.row(issueId);
    if (!before) return;
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    const now = this.stamp();
    if (patch.title !== undefined) { sets.push("title = ?", "title_rev = title_rev + 1"); values.push(patch.title); }
    if (patch.description !== undefined) { sets.push("description = ?", "description_rev = description_rev + 1"); values.push(patch.description); }
    if ((patch.state === undefined) !== (patch.stateId === undefined)) throw new Error("A state change names the state and its category");
    if (patch.state !== undefined && patch.stateId !== undefined) {
      // The time moves only on a change (another state, even of the same
      // category), as in the Postgres adapter.
      // PRLINK L3: a person's (or token's) move fences older pull request events.
      if (patch.stateId !== before.state_id) { sets.push("state_changed_at = ?", "human_state_changed_at = ?"); values.push(now, now); }
      sets.push("state = ?", "state_id = ?", "state_rev = state_rev + 1"); values.push(patch.state, patch.stateId);
    }
    if (patch.priority !== undefined) { sets.push("priority = ?", "priority_rev = priority_rev + 1"); values.push(patch.priority); }
    if (patch.assigneeMemberId !== undefined) { sets.push("assignee_member_id = ?", "assignee_rev = assignee_rev + 1"); values.push(patch.assigneeMemberId); }
    if (patch.dueDate !== undefined) { sets.push("due_date = ?", "due_date_rev = due_date_rev + 1"); values.push(patch.dueDate); }
    if (sets.length === 0) return;
    this.db.run(`UPDATE board_issue SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`, [...values, now, issueId]);
    if (patch.title !== undefined || patch.description !== undefined) {
      this.ftsDelete(before);
      this.ftsInsert(before.row_id as number, patch.title ?? (before.title as string), patch.description ?? (before.description as string));
    }
  }

  async maxRank(organizationId: string, boardId: string, excludeId: string | null): Promise<bigint | null> {
    this.check(organizationId, boardId);
    const r = this.db.query("SELECT max(rank) AS r FROM board_issue WHERE id IS NOT ?").get(excludeId) as { r: number | bigint | null };
    return r.r == null ? null : big(r.r);
  }

  async predecessorRank(organizationId: string, boardId: string, rank: bigint, excludeId: string | null): Promise<bigint | null> {
    this.check(organizationId, boardId);
    const r = this.db.query("SELECT max(rank) AS r FROM board_issue WHERE rank < ? AND id IS NOT ?").get(rank, excludeId) as { r: number | bigint | null };
    return r.r == null ? null : big(r.r);
  }

  async listRanks(organizationId: string, boardId: string, excludeId: string | null): Promise<{ id: string; rank: bigint }[]> {
    this.check(organizationId, boardId);
    return (this.db.query("SELECT id, rank FROM board_issue WHERE id IS NOT ? ORDER BY rank").all(excludeId) as Array<{ id: string; rank: number | bigint }>)
      .map((r) => ({ id: r.id, rank: big(r.rank) }));
  }

  async setRanks(organizationId: string, boardId: string, rows: readonly { id: string; rank: bigint }[]): Promise<void> {
    this.check(organizationId, boardId);
    // Rank compaction is not a semantic change: updated_at and revisions stay.
    const update = this.db.prepare("UPDATE board_issue SET rank = ? WHERE id = ?");
    // A rebalance may pass through a temporary duplicate (the moving issue
    // still holds its old rank); uniqueness is checked once the whole write
    // has run, before COMMIT (assertBoardInvariants), like Postgres's
    // deferred constraint.
    for (const r of rows) update.run(r.rank, r.id);
  }

  async moveIssue(organizationId: string, boardId: string, issueId: string, state: BoardStateCode, stateId: string, rank: bigint, stateChanged: boolean): Promise<void> {
    this.check(organizationId, boardId);
    const now = this.stamp();
    this.db.run(`UPDATE board_issue SET state = ?, state_id = ?, rank = ?, order_rev = order_rev + 1,
      ${stateChanged ? "state_rev = state_rev + 1, state_changed_at = ?, human_state_changed_at = ?," : ""} updated_at = ? WHERE id = ?`,
      stateChanged ? [state, stateId, rank, now, now, now, issueId] : [state, stateId, rank, now, issueId]);
  }

  async moveStateIssues(organizationId: string, boardId: string, fromStateId: string, state: BoardStateCode, stateId: string): Promise<string[]> {
    this.check(organizationId, boardId);
    const now = this.stamp();
    // A person's state change: the time and the person's fence (PRLINK L3)
    // move with it, as in patchIssue. Rank stays.
    const rows = this.db.query(`UPDATE board_issue SET state = ?, state_id = ?, state_rev = state_rev + 1, state_changed_at = ?,
      human_state_changed_at = ?, updated_at = ? WHERE state_id = ? RETURNING id`).all(state, stateId, now, now, now, fromStateId) as Array<{ id: string }>;
    return rows.map((r) => r.id).sort();
  }

  async setStateFromPullRequest(organizationId: string, boardId: string, issueId: string, state: BoardStateCode, stateId: string): Promise<void> {
    this.check(organizationId, boardId);
    const now = this.stamp();
    // Not a person's move: human_state_changed_at stays.
    this.db.run("UPDATE board_issue SET state = ?, state_id = ?, state_rev = state_rev + 1, state_changed_at = ?, updated_at = ? WHERE id = ? AND state_id <> ?",
      [state, stateId, now, now, issueId, stateId]);
  }

  async allocateNumber(organizationId: string, boardId: string): Promise<bigint> {
    this.check(organizationId, boardId);
    const r = this.db.query("UPDATE board_meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'next_issue_number' RETURNING value").get() as { value: string };
    return BigInt(r.value) - 1n;
  }

  async insertIssueAt(input: NewBoardIssue, rank: bigint): Promise<BoardIssueRecord> {
    this.check(input.organizationId, input.boardId);
    const number = await this.allocateNumber(input.organizationId, input.boardId);
    const now = this.stamp();
    this.db.run(`INSERT INTO board_issue (id, number, title, description, state, state_id, priority, assignee_member_id, due_date, rank, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, number, input.title, input.description, input.state, input.stateId, input.priority, input.assigneeMemberId, input.dueDate, rank, now, now]);
    const r = this.row(input.id)!;
    this.ftsInsert(r.row_id as number, input.title, input.description);
    return this.toIssue(r);
  }

  async setIssueArchived(organizationId: string, boardId: string, issueId: string, archived: boolean): Promise<void> {
    this.check(organizationId, boardId);
    const now = this.stamp();
    this.db.run("UPDATE board_issue SET archived_at = ?, archive_rev = archive_rev + 1, updated_at = ? WHERE id = ?",
      [archived ? now : null, now, issueId]);
  }

  async deleteIssue(organizationId: string, boardId: string, issueId: string): Promise<void> {
    this.check(organizationId, boardId);
    const r = this.row(issueId);
    if (!r) return;
    this.ftsDelete(r);
    this.db.run("DELETE FROM board_issue WHERE id = ?", [issueId]);
  }

  async insertActivity(organizationId: string, boardId: string, issueId: string, actorUserId: string | null, action: BoardActivityAction, fields: readonly string[], work?: WorkAttribution | SyncAttribution): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("INSERT INTO board_activity (issue_id, actor_user_id, action, fields, origin, client_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [issueId, actorUserId, action, JSON.stringify(fields), work?.origin ?? "session", work?.clientLabel ?? null, this.stamp()]);
  }

  async markWork(organizationId: string, boardId: string, issueId: string, userId: string, work: WorkAttribution): Promise<void> {
    this.check(organizationId, boardId);
    // Display-only: no updated_at or revision change.
    this.db.run("UPDATE board_issue SET last_work_at = ?, last_work_user_id = ?, last_work_origin = ?, last_work_client = ? WHERE id = ?",
      [this.stamp(), userId, work.origin, work.clientLabel, issueId]);
  }

  async setOpenQuestion(organizationId: string, boardId: string, issueId: string, commentId: string | null): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("UPDATE board_issue SET open_question_comment_id = ? WHERE id = ?", [commentId, issueId]);
  }

  async clearOpenQuestionIf(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<boolean> {
    this.check(organizationId, boardId);
    const r = this.db.query("UPDATE board_issue SET open_question_comment_id = NULL WHERE id = ? AND open_question_comment_id = ? RETURNING id").get(issueId, commentId);
    return r != null;
  }
}
