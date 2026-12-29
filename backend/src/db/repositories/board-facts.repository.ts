// The Postgres facts the board-file adapters take (S1k-1,
// docs/design/board-storage-sqlite-r2.md sections 15.3 and 15.4): members
// and their write rights, users' names, assignability, membership, the
// actor's role and member ID, and the board's GitHub bindings. Role rules
// are the Postgres reads' own: a role string qualifies when every
// comma-separated constituent is known and one is write-capable.
import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type { BoardRolePolicy } from "../../services/board-ports";
import type { BoardMemberFact, BoardIssueReadFacts } from "./board-sqlite/issue-read.repository";
import type { BoardIssueWriteFacts } from "./board-sqlite/issue-write.repository";
import type { BoardReceiptFacts } from "./board-sqlite/receipt.repository";
import { DrizzleBoardGitHubFacts } from "./board-github-facts.repository";
import type { BoardGitHubBindingFact } from "./board-sqlite/github-facts";

/** How long a work summary waits for its Postgres facts (as the Postgres summary's groups did). */
export const SUMMARY_FACTS_TIMEOUT_MS = 2_000;

/** Postgres query_canceled: the statement timeout fired. */
function isStatementTimeout(error: unknown): boolean {
  for (let e: unknown = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "57014") return true;
  }
  return false;
}

const textArray = (values: readonly string[]) => sql`ARRAY[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::text[]`;
const writeCapable = (roles: BoardRolePolicy) => sql`(string_to_array(m.role, ',') <@ ${textArray(roles.knownRoles)}
  AND string_to_array(m.role, ',') && ${textArray(roles.writeRoles)})`;

export class DrizzleBoardFacts implements BoardIssueReadFacts, BoardIssueWriteFacts, BoardReceiptFacts {
  private readonly github: DrizzleBoardGitHubFacts;

  constructor(private readonly db: DbExecutor) {
    this.github = new DrizzleBoardGitHubFacts(db);
  }

  async members(organizationId: string, roles: BoardRolePolicy, db: DbExecutor = this.db): Promise<ReadonlyMap<string, BoardMemberFact>> {
    const result = await db.execute<{ id: string; name: string | null; write_capable: boolean }>(sql`
      SELECT m.id, u.name, ${writeCapable(roles)} AS write_capable FROM member m LEFT JOIN "user" u ON u.id = m.user_id
      WHERE m.organization_id = ${organizationId}`);
    return new Map(result.rows.map((r) => [r.id, { name: r.name ?? null, writeCapable: r.write_capable === true }]));
  }

  /** The workspace's current members only: user IDs come from the board
   *  file, which is untrusted input, so another workspace's user never
   *  resolves to a name. */
  async userNames(organizationId: string, userIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (userIds.length === 0) return new Map();
    const result = await this.db.execute<{ id: string; name: string }>(sql`SELECT DISTINCT u.id, u.name FROM "user" u
      JOIN member m ON m.user_id = u.id AND m.organization_id = ${organizationId}
      WHERE u.id = ANY(${textArray(userIds)})`);
    return new Map(result.rows.map((r) => [r.id, r.name]));
  }

  async isAssignable(organizationId: string, memberId: string, roles: BoardRolePolicy): Promise<boolean> {
    const result = await this.db.execute<{ ok: boolean }>(sql`SELECT ${writeCapable(roles)} AS ok FROM member m
      WHERE m.organization_id = ${organizationId} AND m.id = ${memberId}`);
    return result.rows[0]?.ok === true;
  }

  async isMember(organizationId: string, memberId: string): Promise<boolean> {
    const result = await this.db.execute(sql`SELECT 1 FROM member WHERE organization_id = ${organizationId} AND id = ${memberId}`);
    return result.rows.length > 0;
  }

  async findMemberRole(organizationId: string, userId: string): Promise<string | null> {
    const result = await this.db.execute<{ role: string }>(sql`
      SELECT role FROM member WHERE organization_id = ${organizationId} AND user_id = ${userId} LIMIT 1`);
    return result.rows[0]?.role ?? null;
  }

  async findMemberId(organizationId: string, userId: string): Promise<string | null> {
    const result = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM member WHERE organization_id = ${organizationId} AND user_id = ${userId} LIMIT 1`);
    return result.rows[0]?.id ?? null;
  }

  bindings(organizationId: string, boardId: string): Promise<ReadonlyMap<string, BoardGitHubBindingFact>> {
    return this.github.bindings(organizationId, boardId);
  }

  /** Both reads in one read-only transaction under a 2-second statement
   *  timeout, which covers waiting on a lock (MED-1037); null on timeout. */
  async summaryFacts(organizationId: string, boardId: string, roles: BoardRolePolicy) {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '${sql.raw(String(SUMMARY_FACTS_TIMEOUT_MS))}ms'`);
        const members = await this.members(organizationId, roles, tx);
        const bindings = await new DrizzleBoardGitHubFacts(tx).bindings(organizationId, boardId);
        // Inside a caller's transaction this is a savepoint: leave its timeout as it was.
        await tx.execute(sql`SET LOCAL statement_timeout = DEFAULT`);
        return { members, bindings };
      }, { accessMode: "read only" });
    } catch (error) {
      if (isStatementTimeout(error)) return null;
      throw error;
    }
  }
}
