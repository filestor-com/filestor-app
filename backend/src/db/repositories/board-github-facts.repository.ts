// The Postgres side of the board-file adapters' GitHub binding facts
// (S1j-1, docs/design/board-storage-sqlite-r2.md section 15.7): each
// binding of a board with its quarantine, decided by the same SQL the
// Postgres reads use.
import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import { BINDING_QUARANTINED_SQL } from "./board-github-quarantine";
import type { BoardGitHubBindingFact, BoardGitHubFacts } from "./board-sqlite/github-facts";

export class DrizzleBoardGitHubFacts implements BoardGitHubFacts {
  constructor(private readonly db: DbExecutor) {}

  async bindings(organizationId: string, boardId: string): Promise<ReadonlyMap<string, BoardGitHubBindingFact>> {
    const result = await this.db.execute<{ id: string; repository_id: string; status: string; mode: string; quarantined: boolean }>(sql`
      SELECT gb.id, gb.repository_id::text AS repository_id, gb.status, gb.mode, COALESCE(${sql.raw(BINDING_QUARANTINED_SQL)}, false) AS quarantined
      FROM board_github_binding gb
      LEFT JOIN board_github_account ga ON ga.organization_id = gb.organization_id AND ga.id = gb.account_id
      WHERE gb.organization_id = ${organizationId} AND gb.board_id = ${boardId}`);
    return new Map(result.rows.map((r) => [r.id, {
      repositoryId: Number(r.repository_id),
      status: r.status as BoardGitHubBindingFact["status"],
      mode: r.mode as BoardGitHubBindingFact["mode"],
      quarantined: r.quarantined === true,
    }]));
  }
}
