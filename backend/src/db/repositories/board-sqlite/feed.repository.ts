// The board-wide activity feed over one board's SQLite database (S1g,
// docs/design/board-storage-sqlite-r2.md section 15): newest first on
// (created_at, sequence), archived issues flagged, actor names resolved from
// Postgres (a deleted user reads as no user). Activity on an issue an import
// left is shown like any other: copies are no longer quarantined
// (docs/design/board-github-imports-removed.md, PR 3d).
import type { Database } from "bun:sqlite";
import type { BoardDatabase } from "../../../services/board-store-ports";
import type { BoardActivityAction, BoardActivityOrigin, BoardFeedQuery, BoardFeedRecord, BoardFeedRepository } from "../../../services/board-ports";
import type { BoardUserFacts } from "./comment.repository";

type Row = Record<string, unknown>;

export class SqliteBoardFeedRepository implements BoardFeedRepository {
  private readonly db: Database;

  constructor(db: BoardDatabase, private readonly scope: { organizationId: string; boardId: string }, private readonly facts: BoardUserFacts) {
    this.db = db as unknown as Database;
  }

  async listBoardActivity(query: BoardFeedQuery): Promise<BoardFeedRecord[]> {
    if (query.organizationId !== this.scope.organizationId || query.boardId !== this.scope.boardId) {
      throw new Error("Board database opened for another board");
    }
    const where: string[] = [];
    const params: Array<string | bigint | number> = [];
    if (query.origin !== null) { where.push("a.origin = ?"); params.push(query.origin); }
    if (query.after !== null) {
      where.push("(a.created_at < ? OR (a.created_at = ? AND a.sequence < ?))");
      params.push(query.after.createdAt, query.after.createdAt, query.after.sequence);
    }
    const rows = this.db.query(`SELECT a.sequence, a.created_at, a.action, a.fields, a.issue_id, i.number AS issue_number,
        i.archived_at IS NOT NULL AS issue_archived, a.actor_user_id, a.origin, a.client_label
      FROM board_activity a JOIN board_issue i ON i.id = a.issue_id
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY a.created_at DESC, a.sequence DESC LIMIT ?`).all(...params, query.limit) as Row[];
    const ids = [...new Set(rows.map((r) => r.actor_user_id as string | null).filter((id): id is string => id !== null))];
    const users = ids.length > 0 ? await this.facts.userNames(this.scope.organizationId, ids) : new Map<string, string>();
    return rows.map((r) => {
      const actor = typeof r.actor_user_id === "string" && users.has(r.actor_user_id) ? r.actor_user_id : null;
      return {
        sequence: BigInt(r.sequence as bigint),
        createdAt: new Date(r.created_at as string),
        createdAtKey: r.created_at as string,
        action: r.action as BoardActivityAction,
        fields: JSON.parse(r.fields as string) as string[],
        issueId: r.issue_id as string,
        issueNumber: BigInt(r.issue_number as bigint),
        issueArchived: Number(r.issue_archived) === 1,
        actorUserId: actor,
        actorName: actor === null ? null : users.get(actor)!,
        origin: r.origin as BoardActivityOrigin,
        clientLabel: (r.client_label as string | null) ?? null,
      };
    });
  }
}
