// A board's job checkpoint and pull requests, read outside a page write
// (S1k-5, docs/design/board-storage-sqlite-r2.md section 15.7; S1l-3a). An
// unknown board reads as an empty one: no checkpoint, no pull requests.
import type { BoardJobFileReads, BoardJobReads, BoardJobStorage } from "../../services/board-job-pages";
import type { BoardRecordSigner } from "../../services/board-store-ports";
import type { BoardStorageRoute } from "./board-storage-route";
import { SqliteBoardJobCheckpoints } from "./board-sqlite/job-checkpoint.repository";
import { SqliteBoardPullRequestRepository } from "./board-sqlite/pull-request.repository";
import type { BoardGitHubFacts } from "./board-sqlite/github-facts";

export class StorageRoutedJobFileReads implements BoardJobFileReads {
  constructor(private readonly route: BoardStorageRoute, private readonly facts: BoardGitHubFacts, private readonly signer: BoardRecordSigner) {}

  storage(organizationId: string, boardId: string, jobId: string): Promise<BoardJobStorage> {
    return this.route.read({ organizationId, boardId },
      async (db, scope) => ({ checkpoint: await new SqliteBoardJobCheckpoints(db, scope, this.signer).find(jobId) }));
  }

  github<T>(organizationId: string, boardId: string, read: (records: BoardJobReads) => Promise<T>): Promise<T> {
    return this.route.read({ organizationId, boardId }, (db, scope) => read({
      pulls: new SqliteBoardPullRequestRepository(db, scope, this.facts),
    }));
  }
}
