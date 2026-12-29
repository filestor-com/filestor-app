import { sql, type SQL } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type {
  BoardAssigneeQuery,
  BoardAudienceRecord,
  BoardAssigneeRecord,
  BoardCatalogReads,
  BoardListQuery,
  BoardReadMode,
  BoardReadScope,
  BoardRecord,
  BoardRolePolicy,
} from "../../services/board-ports";

type Row = Record<string, unknown>;

// Raw execute() bypasses Drizzle's column mapping: timestamptz arrives as text.
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(v as string));
const dateOrNull = (v: unknown): Date | null => (v === null || v === undefined ? null : date(v));

const BOARD_COLUMNS = sql.raw(
  "b.organization_id, b.id, b.key, b.name, b.read_mode, b.settings_rev, b.archived_at, b.created_at, b.updated_at, b.root_id");

function toBoard(r: Row): BoardRecord {
  return {
    organizationId: r.organization_id as string,
    id: r.id as string,
    key: r.key as string,
    name: r.name as string,
    readMode: r.read_mode as BoardReadMode,
    settingsRev: BigInt(r.settings_rev as string),
    archivedAt: dateOrNull(r.archived_at),
    createdAt: date(r.created_at),
    updatedAt: date(r.updated_at),
    rootId: r.root_id as string,
  };
}

const textArray = (values: readonly string[]) => sql`ARRAY[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::text[]`;

/** A role string qualifies when every comma-separated constituent is known
 *  and at least one is write-capable (the service supplies both sets). */
function writeCapable(role: SQL, roles: BoardRolePolicy): SQL {
  return sql`(string_to_array(${role}, ',') <@ ${textArray(roles.knownRoles)}
    AND string_to_array(${role}, ',') && ${textArray(roles.writeRoles)})`;
}

/** Readability predicate for alias `b` (docs/design/board-m1-domain.md
 *  § Access): viewers see open boards and restricted boards granted to a
 *  group they belong to, joined through their live membership. */
function readable(scope: BoardReadScope): SQL {
  if (scope.kind === "all") return sql`TRUE`;
  return sql`(b.read_mode = 'open' OR EXISTS (
    SELECT 1 FROM board_group_grant g
    JOIN group_member gm ON gm.group_id = g.group_id
    JOIN member m ON m.user_id = gm.user_id AND m.organization_id = g.organization_id
    WHERE g.organization_id = b.organization_id AND g.board_id = b.id AND gm.user_id = ${scope.userId}))`;
}

/** The Postgres catalog's reads (S1l-3b: a board's issues are read from its file). */
export class DrizzleBoardReadRepository implements BoardCatalogReads {
  constructor(private readonly db: DbExecutor) {}

  async listBoards(query: BoardListQuery): Promise<BoardRecord[]> {
    const result = await this.db.execute<Row>(sql`
      SELECT ${BOARD_COLUMNS} FROM board b
      WHERE b.organization_id = ${query.organizationId}
        AND b.deleting_at IS NULL
        AND ${query.includeArchived ? sql`TRUE` : sql`b.archived_at IS NULL`}
        AND ${readable(query.scope)}
        AND ${query.afterKey === null ? sql`TRUE` : sql`b.key > ${query.afterKey}`}
      ORDER BY b.key
      LIMIT ${query.limit}`);
    return result.rows.map(toBoard);
  }

  async findBoard(organizationId: string, boardId: string, scope: BoardReadScope): Promise<BoardRecord | null> {
    const result = await this.db.execute<Row>(sql`
      SELECT ${BOARD_COLUMNS} FROM board b
      WHERE b.organization_id = ${organizationId} AND b.id = ${boardId} AND b.deleting_at IS NULL AND ${readable(scope)}`);
    return result.rows[0] ? toBoard(result.rows[0]) : null;
  }

  async audience(organizationId: string, boardId: string, roles: BoardRolePolicy): Promise<BoardAudienceRecord | null> {
    const board = await this.db.execute<{ read_mode: string; settings_rev: string }>(sql`
      SELECT read_mode, settings_rev FROM board WHERE organization_id = ${organizationId} AND id = ${boardId} AND deleting_at IS NULL`);
    const row = board.rows[0];
    if (!row) return null;
    const groups = await this.db.execute<{ id: string; name: string }>(sql`
      SELECT g.id, g.name FROM board_group_grant bg JOIN "group" g ON g.id = bg.group_id AND g.organization_id = bg.organization_id
      WHERE bg.organization_id = ${organizationId} AND bg.board_id = ${boardId} ORDER BY lower(g.name), g.id`);
    // Each member's strongest recognized role; an unrecognized constituent
    // makes the member read nothing, as BoardAccessService decides.
    const counts = await this.db.execute<{ owners: number; admins: number; editors: number; viewers: number }>(sql`
      WITH m AS (
        SELECT m.user_id, string_to_array(m.role, ',') AS parts FROM member m
        WHERE m.organization_id = ${organizationId} AND string_to_array(m.role, ',') <@ ${textArray(roles.knownRoles)}
      )
      SELECT
        count(*) FILTER (WHERE 'owner' = ANY(parts))::int AS owners,
        count(*) FILTER (WHERE 'admin' = ANY(parts) AND NOT 'owner' = ANY(parts))::int AS admins,
        count(*) FILTER (WHERE 'editor' = ANY(parts) AND NOT parts && ARRAY['admin','owner'])::int AS editors,
        count(*) FILTER (WHERE NOT parts && ARRAY['editor','admin','owner'] AND (${row.read_mode} = 'open' OR EXISTS (
          SELECT 1 FROM board_group_grant bg JOIN group_member gm ON gm.group_id = bg.group_id
          WHERE bg.organization_id = ${organizationId} AND bg.board_id = ${boardId} AND gm.user_id = m.user_id)))::int AS viewers
      FROM m`);
    const c = counts.rows[0]!;
    return {
      readMode: row.read_mode as BoardReadMode,
      settingsRev: BigInt(row.settings_rev),
      readers: { owners: Number(c.owners), admins: Number(c.admins), editors: Number(c.editors), viewers: Number(c.viewers) },
      groups: groups.rows.map((g) => ({ id: g.id, name: g.name })),
    };
  }

  async listGroupIds(organizationId: string, boardId: string): Promise<string[]> {
    const result = await this.db.execute<{ group_id: string }>(sql`
      SELECT group_id FROM board_group_grant WHERE organization_id = ${organizationId} AND board_id = ${boardId} ORDER BY group_id`);
    return result.rows.map((r) => r.group_id);
  }

  async findMemberId(organizationId: string, userId: string): Promise<string | null> {
    const result = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM member WHERE organization_id = ${organizationId} AND user_id = ${userId} LIMIT 1`);
    return result.rows[0]?.id ?? null;
  }

  async listAssignees(query: BoardAssigneeQuery): Promise<BoardAssigneeRecord[]> {
    const result = await this.db.execute<{ member_id: string; name: string }>(sql`
      SELECT m.id AS member_id, u.name
      FROM member m JOIN "user" u ON u.id = m.user_id
      WHERE m.organization_id = ${query.organizationId}
        AND ${writeCapable(sql`m.role`, query.roles)}
        AND ${query.namePattern === null ? sql`TRUE` : sql`lower(u.name) LIKE lower(${query.namePattern}) ESCAPE '!'`}
        AND ${query.after === null ? sql`TRUE` : sql`(u.name, m.id) > (${query.after.name}, ${query.after.memberId})`}
      ORDER BY u.name, m.id
      LIMIT ${query.limit}`);
    return result.rows.map((r) => ({ memberId: r.member_id, name: r.name }));
  }
}

