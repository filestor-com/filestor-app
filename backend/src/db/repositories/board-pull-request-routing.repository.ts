// The binding catalog as the cross-board pull request router (S1j-3,
// docs/design/board-storage-sqlite-r2.md section 15.5, amended): the
// workspace's bucket boards with a binding on a repository.
import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type { BoardPullRequestRouting } from "../../services/board-cross-board-pulls.service";

export class DrizzleBoardPullRequestRouting implements BoardPullRequestRouting {
  constructor(private readonly db: DbExecutor) {}

  async bucketBoardsBinding(organizationId: string, repositoryId: number, options: { live: boolean; fromBoardId: string | null }): Promise<string[]> {
    const result = await this.db.execute<{ board_id: string }>(sql`SELECT DISTINCT gb.board_id FROM board_github_binding gb
      WHERE gb.organization_id = ${organizationId} AND gb.repository_id = ${repositoryId}
        ${options.live ? sql`AND gb.status NOT IN ('unlinked', 'removing')` : sql``}
        ${options.fromBoardId === null ? sql`` : sql`AND gb.board_id >= ${options.fromBoardId}`}
      ORDER BY gb.board_id`);
    return result.rows.map((r) => r.board_id);
  }
}
