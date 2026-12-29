// Comments, questions and per-issue activity over one board's SQLite
// database (S1g, docs/design/board-storage-sqlite-r2.md section 15).
// Implements BoardCommentReadRepository and BoardCommentWriteRepository
// inside the BoardStore transaction for the board. User IDs (authors,
// resolvers, actors) are resolved from Postgres when read: a user who no
// longer exists reads as no user, as Postgres's ON DELETE SET NULL gives
// (section 15.3). Redaction nulls the body; the store's compact option
// rebuilds the file so the removed text leaves no free pages (section 7).
import type { Database } from "bun:sqlite";
import type { BoardDatabase } from "../../../services/board-store-ports";
import type {
  BoardActivityAction, BoardActivityRecord, BoardCommentIntent, BoardCommentReadRepository, BoardCommentRecord,
  BoardCommentWriteRepository, BoardQuestionResolution, BoardQuestionState, WorkAttribution,
} from "../../../services/board-ports";

type Row = Record<string, unknown>;

/** Postgres facts the board file cannot answer. */
export interface BoardUserFacts {
  /** Names of the workspace's current members among these users; any other
   *  ID reads as no user. The board file is untrusted input (section 7), so
   *  a planted ID from another workspace must not reveal a name. */
  userNames(organizationId: string, userIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

const COMMENT = `issue_id, id, author_user_id, body, redacted_at, body_rev, created_at, updated_at, origin, client_label,
  intent, question_state, question_resolved_reason, question_resolved_at, question_resolved_by_user_id`;

/** Resolves user IDs in one batch; a deleted user becomes null. */
async function names(facts: BoardUserFacts, organizationId: string, ids: Array<string | null>): Promise<ReadonlyMap<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  return wanted.length > 0 ? facts.userNames(organizationId, wanted) : new Map();
}

export class SqliteBoardCommentRepository implements BoardCommentReadRepository, BoardCommentWriteRepository {
  private readonly db: Database;

  constructor(
    db: BoardDatabase,
    private readonly scope: { organizationId: string; boardId: string },
    private readonly facts: BoardUserFacts,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = db as unknown as Database;
  }

  private check(organizationId: string, boardId: string): void {
    if (organizationId !== this.scope.organizationId || boardId !== this.scope.boardId) {
      throw new Error("Board database opened for another board");
    }
  }

  private async toComments(rows: Row[]): Promise<BoardCommentRecord[]> {
    const users = await names(this.facts, this.scope.organizationId, rows.flatMap((r) => [r.author_user_id as string | null, r.question_resolved_by_user_id as string | null]));
    const live = (id: unknown) => (typeof id === "string" && users.has(id) ? id : null);
    return rows.map((r) => {
      const author = live(r.author_user_id);
      const resolver = live(r.question_resolved_by_user_id);
      return {
        organizationId: this.scope.organizationId,
        boardId: this.scope.boardId,
        issueId: r.issue_id as string,
        id: r.id as string,
        authorUserId: author,
        authorName: author === null ? null : users.get(author)!,
        body: (r.body as string | null) ?? null,
        redactedAt: r.redacted_at == null ? null : new Date(r.redacted_at as string),
        bodyRev: BigInt(r.body_rev as bigint),
        createdAt: new Date(r.created_at as string),
        updatedAt: new Date(r.updated_at as string),
        createdAtKey: r.created_at as string,
        origin: r.origin as BoardCommentRecord["origin"],
        clientLabel: (r.client_label as string | null) ?? null,
        intent: r.intent as BoardCommentIntent,
        question: r.intent === "question" ? {
          state: r.question_state as BoardQuestionState,
          reason: (r.question_resolved_reason as BoardQuestionResolution | null) ?? null,
          resolvedAt: r.question_resolved_at == null ? null : new Date(r.question_resolved_at as string),
          resolvedByUserId: resolver,
          resolvedByName: resolver === null ? null : users.get(resolver)!,
        } : null,
      };
    });
  }

  async listComments(organizationId: string, boardId: string, issueId: string, after: { createdAt: string; id: string } | null, limit: number, order: "asc" | "desc" = "asc"): Promise<BoardCommentRecord[]> {
    this.check(organizationId, boardId);
    const desc = order === "desc";
    const keyset = after === null ? "" : desc
      ? "AND (created_at < ? OR (created_at = ? AND id < ?))"
      : "AND (created_at > ? OR (created_at = ? AND id > ?))";
    const rows = this.db.query(`SELECT ${COMMENT} FROM board_comment WHERE issue_id = ? ${keyset}
      ORDER BY ${desc ? "created_at DESC, id DESC" : "created_at, id"} LIMIT ?`)
      .all(issueId, ...(after === null ? [] : [after.createdAt, after.createdAt, after.id]), limit) as Row[];
    return this.toComments(rows);
  }

  async findComment(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<BoardCommentRecord | null> {
    this.check(organizationId, boardId);
    const row = this.db.query(`SELECT ${COMMENT} FROM board_comment WHERE issue_id = ? AND id = ?`).get(issueId, commentId) as Row | null;
    return row ? (await this.toComments([row]))[0]! : null;
  }

  async listActivity(organizationId: string, boardId: string, issueId: string, afterSequence: bigint | null, limit: number): Promise<BoardActivityRecord[]> {
    this.check(organizationId, boardId);
    const rows = this.db.query(`SELECT sequence, action, fields, actor_user_id, created_at, origin, client_label FROM board_activity
      WHERE issue_id = ? ${afterSequence === null ? "" : "AND sequence > ?"} ORDER BY sequence LIMIT ?`)
      .all(issueId, ...(afterSequence === null ? [] : [afterSequence]), limit) as Row[];
    const users = await names(this.facts, this.scope.organizationId, rows.map((r) => r.actor_user_id as string | null));
    return rows.map((r) => {
      const actor = typeof r.actor_user_id === "string" && users.has(r.actor_user_id) ? r.actor_user_id : null;
      return {
        sequence: BigInt(r.sequence as bigint),
        action: r.action as BoardActivityAction,
        fields: JSON.parse(r.fields as string) as string[],
        actorUserId: actor,
        actorName: actor === null ? null : users.get(actor)!,
        createdAt: new Date(r.created_at as string),
        origin: r.origin as BoardActivityRecord["origin"],
        clientLabel: (r.client_label as string | null) ?? null,
      };
    });
  }

  async countComments(organizationId: string, boardId: string, issueId: string): Promise<number> {
    this.check(organizationId, boardId);
    return Number((this.db.query("SELECT count(*) AS n FROM board_comment WHERE issue_id = ?").get(issueId) as { n: bigint }).n);
  }

  async insertComment(organizationId: string, boardId: string, issueId: string, id: string, authorUserId: string, body: string,
    options: { work?: WorkAttribution; intent?: BoardCommentIntent } = {}): Promise<void> {
    this.check(organizationId, boardId);
    const intent = options.intent ?? "comment";
    const now = this.now().toISOString();
    this.db.run(`INSERT INTO board_comment (id, issue_id, author_user_id, body, created_at, updated_at, origin, client_label, intent, question_state)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, issueId, authorUserId, body, now, now, options.work?.origin ?? "session", options.work?.clientLabel ?? null, intent, intent === "question" ? "open" : null]);
  }

  async resolveQuestion(organizationId: string, boardId: string, issueId: string, commentId: string,
    state: Exclude<BoardQuestionState, "open">, reason: BoardQuestionResolution, byUserId: string | null): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run(`UPDATE board_comment SET question_state = ?, question_resolved_reason = ?, question_resolved_at = ?, question_resolved_by_user_id = ?
      WHERE issue_id = ? AND id = ? AND intent = 'question' AND question_state = 'open'`,
      [state, reason, this.now().toISOString(), byUserId, issueId, commentId]);
  }

  /** The board has one writer: reading the comment is enough. */
  async lockComment(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<BoardCommentRecord | null> {
    return this.findComment(organizationId, boardId, issueId, commentId);
  }

  async updateBody(organizationId: string, boardId: string, issueId: string, commentId: string, body: string): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("UPDATE board_comment SET body = ?, body_rev = body_rev + 1, updated_at = ? WHERE issue_id = ? AND id = ?",
      [body, this.now().toISOString(), issueId, commentId]);
  }

  async redact(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<void> {
    this.check(organizationId, boardId);
    const now = this.now().toISOString();
    this.db.run("UPDATE board_comment SET body = NULL, redacted_at = ?, body_rev = body_rev + 1, updated_at = ? WHERE issue_id = ? AND id = ?",
      [now, now, issueId, commentId]);
  }
}
