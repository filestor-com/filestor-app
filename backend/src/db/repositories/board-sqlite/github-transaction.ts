// The bucket GitHub transaction (S1k-4a, docs/design/board-storage-sqlite-r2.md
// sections 15.3 and 15.7): the bucket board transaction, plus the board
// file's pull requests. Bindings and GitHub accounts stay in Postgres: they
// are read from the pool, and their writes are refused inside a board file
// write, which may run again (section 15.2). Binding operations run in their
// own Postgres transaction (S1k-4b).
import type { BoardDatabase } from "../../../services/board-store-ports";
import type { GitHubAccountRepository, GitHubBindingRepository, GitHubImportTransaction } from "../../../services/board-github-ports";
import { bucketBoardTransaction, type BucketBoardTransactionDeps } from "./board-transaction";
import { SqliteBoardPullRequestRepository } from "./pull-request.repository";
import { SqliteBoardJobCheckpoints } from "./job-checkpoint.repository";

export interface BucketGitHubTransactionDeps extends BucketBoardTransactionDeps {
  bindings: GitHubBindingRepository;
  accounts: GitHubAccountRepository;
}

const refused = (what: string) => (): never => {
  throw new Error(`${what} is not available inside a board file write`);
};

/** Binding reads from the pool; a lock is a plain read (the store serializes the board). */
function readOnlyBindings(bindings: GitHubBindingRepository): GitHubBindingRepository {
  return {
    listForBoard: (...a) => bindings.listForBoard(...a),
    listLiveForAccountRepositories: (...a) => bindings.listLiveForAccountRepositories(...a),
    find: (...a) => bindings.find(...a),
    findLive: (...a) => bindings.findLive(...a),
    countLive: (...a) => bindings.countLive(...a),
    findById: (...a) => bindings.findById(...a),
    listPullRequestLinksForRepository: (...a) => bindings.listPullRequestLinksForRepository(...a),
    findActiveBoardByKey: (...a) => bindings.findActiveBoardByKey(...a),
    lockById: (organizationId, bindingId) => bindings.findById(organizationId, bindingId),
    create: refused("bindings.create"),
    restart: refused("bindings.restart"),
    pause: refused("bindings.pause"),
    setSyncState: refused("bindings.setSyncState"),
    finish: refused("bindings.finish"),
    resumeFromAccessPause: refused("bindings.resumeFromAccessPause"),
    unlink: refused("bindings.unlink"),
    releasePullRequestLinks: refused("bindings.releasePullRequestLinks"),
    deleteBinding: refused("bindings.deleteBinding"),
  };
}

function readOnlyAccounts(accounts: GitHubAccountRepository): GitHubAccountRepository {
  return {
    lockOrganization: async () => {},
    list: (...a) => accounts.list(...a),
    find: (...a) => accounts.find(...a),
    lock: (organizationId, accountId) => accounts.find(organizationId, accountId),
    findByInstallation: (...a) => accounts.findByInstallation(...a),
    count: (...a) => accounts.count(...a),
    upsert: refused("githubAccounts.upsert"),
    verify: refused("githubAccounts.verify"),
    markUnverified: refused("githubAccounts.markUnverified"),
    delete: refused("githubAccounts.delete"),
    setRateLimitedUntil: refused("githubAccounts.setRateLimitedUntil"),
    spendP2Budget: refused("githubAccounts.spendP2Budget"),
  };
}

export async function bucketGitHubTransaction(db: BoardDatabase, scope: { organizationId: string; boardId: string }, deps: BucketGitHubTransactionDeps): Promise<GitHubImportTransaction> {
  const board = await bucketBoardTransaction(db, scope, deps);
  return {
    ...board,
    // S1k-5: the board-writing jobs' fenced checkpoints (S1j-4).
    fileCheckpoints: new SqliteBoardJobCheckpoints(db, scope, deps.signer),
    githubAccounts: readOnlyAccounts(deps.accounts),
    bindings: readOnlyBindings(deps.bindings),
    pulls: new SqliteBoardPullRequestRepository(db, scope, deps.facts, deps.now),
  };
}
