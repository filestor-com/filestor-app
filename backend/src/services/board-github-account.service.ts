// Connected GitHub accounts: list, detail, Check now, repository access and
// disconnect (docs/design/board-github.md § G1 contract). Workspace admins
// and owners only. Disconnect is local: the app is never uninstalled on
// GitHub. Accounts connected earlier still list while GitHub is off.
import { GITHUB_ACCOUNT_PAGE_SIZE } from "@filestor/shared/board-github";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { BoardError } from "./board-errors";
import { installationFacts, liveGitHubManager, requireGitHubManager } from "./board-github-facts";
import {
  GitHubProviderError,
  type GitHubAccountCursor, type GitHubAccountRecord, type GitHubAccountRepository, type GitHubAppPort,
  type GitHubRepositoryPage, type GitHubUnitOfWork,
} from "./board-github-ports";
import type { BoardAuditRequest } from "./board-ports";
import type { RequestContext } from "./request-context";

export interface GitHubAccountPageResult {
  enabled: boolean;
  items: GitHubAccountRecord[];
  nextCursor: string | null;
}

function encodeCursor(cursor: GitHubAccountCursor): string {
  return Buffer.from(JSON.stringify([cursor.login, cursor.id])).toString("base64url");
}

function decodeCursor(text: string): GitHubAccountCursor {
  try {
    const value = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as unknown;
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "string" && value[0] && value[1]) {
      return { login: value[0], id: value[1] };
    }
  } catch {
    // fall through
  }
  throw new BoardError("BOARD_INVALID_CURSOR");
}

/** A rate limit or outage as the route's error, with GitHub's wait. */
function providerError(error: GitHubProviderError): BoardError {
  if (error.kind === "rate_limited") {
    const seconds = error.retryAt ? Math.max(1, Math.ceil((error.retryAt.getTime() - Date.now()) / 1_000)) : 60;
    return new BoardError("BOARD_GITHUB_RATE_LIMITED", undefined, { retryAfterSeconds: Math.min(seconds, 3_600) });
  }
  return new BoardError("BOARD_GITHUB_UNAVAILABLE");
}

export class BoardGitHubAccountService {
  private readonly now: () => Date;

  constructor(private readonly deps: {
    github: GitHubAppPort | null;
    accounts: GitHubAccountRepository;
    uow: GitHubUnitOfWork;
    now?: () => Date;
  }) {
    this.now = deps.now ?? (() => new Date());
  }

  async list(ctx: RequestContext, cursor: string | undefined): Promise<GitHubAccountPageResult> {
    requireGitHubManager(ctx);
    const after = cursor ? decodeCursor(cursor) : null;
    const rows = await this.deps.accounts.list(ctx.organizationId, after, GITHUB_ACCOUNT_PAGE_SIZE + 1);
    const items = rows.slice(0, GITHUB_ACCOUNT_PAGE_SIZE);
    const last = items.at(-1);
    return {
      enabled: this.deps.github !== null,
      items,
      nextCursor: rows.length > GITHUB_ACCOUNT_PAGE_SIZE && last ? encodeCursor({ login: last.login, id: last.id }) : null,
    };
  }

  async get(ctx: RequestContext, accountId: string): Promise<GitHubAccountRecord> {
    requireGitHubManager(ctx);
    return this.account(ctx, accountId);
  }

  /** Check now: GitHub's answer replaces the stored facts. A removed
   *  installation is recorded as removed; an unanswered check as
   *  unreachable, keeping the last verified time. The answer is stored in a
   *  transaction that rechecks the actor's live role, since GitHub's reply
   *  can arrive after a demotion. */
  async check(ctx: RequestContext, accountId: string): Promise<GitHubAccountRecord> {
    requireGitHubManager(ctx);
    const github = this.github();
    const account = await this.account(ctx, accountId);
    type Result = { verified: ReturnType<typeof installationFacts> } | { status: "removed" | "unreachable"; errorCode: string };
    let result: Result;
    try {
      const installation = await github.getInstallation(account.installationId);
      result = installation.appId === github.appId
        ? { verified: installationFacts(installation, this.now()) }
        : { status: "removed", errorCode: "GITHUB_APP_MISMATCH" };
    } catch (error) {
      if (!(error instanceof GitHubProviderError)) throw error;
      result = error.kind === "not_found"
        ? { status: "removed", errorCode: "GITHUB_INSTALLATION_REMOVED" }
        : { status: "unreachable", errorCode: error.kind === "rate_limited" ? "GITHUB_RATE_LIMITED" : "GITHUB_UNAVAILABLE" };
    }
    const updated = await this.deps.uow.run(async (tx) => {
      if (!await liveGitHubManager(tx, ctx)) throw new BoardError("BOARD_FORBIDDEN");
      if ("verified" in result) return tx.accounts.verify(ctx.organizationId, account.id, result.verified);
      // G3d: a failed check never lifts a confirmed suspension or removal
      // (it would end the quarantine); only a successful one does. The
      // status is the locked row's, so a webhook stored while GitHub was
      // asked counts too.
      const current = await tx.accounts.lock(ctx.organizationId, account.id);
      if (!current) return null;
      const confirmedLoss = current.status === "suspended" || current.status === "removed";
      const status = result.status === "unreachable" && confirmedLoss ? current.status as "suspended" | "removed" : result.status;
      return tx.accounts.markUnverified(ctx.organizationId, account.id, status, result.errorCode);
    });
    if (!updated) throw new BoardError("BOARD_GITHUB_ACCOUNT_NOT_FOUND");
    return updated;
  }

  /** One page of the installation's repository access. A failure is an
   *  error (access unknown), never an empty list. */
  async repositories(ctx: RequestContext, accountId: string, page: number): Promise<GitHubRepositoryPage> {
    requireGitHubManager(ctx);
    const github = this.github();
    const account = await this.account(ctx, accountId);
    if (account.status === "removed" || account.status === "suspended") throw new BoardError("BOARD_GITHUB_ACCOUNT_INACTIVE");
    try {
      return await github.listInstallationRepositories(account.installationId, page);
    } catch (error) {
      if (!(error instanceof GitHubProviderError)) throw error;
      if (error.kind === "not_found") {
        // The installation is gone: its token can't be minted any more. The
        // removal is stored only for someone who still manages GitHub here.
        await this.deps.uow.run(async (tx) => {
          if (!await liveGitHubManager(tx, ctx)) throw new BoardError("BOARD_FORBIDDEN");
          await tx.accounts.markUnverified(ctx.organizationId, account.id, "removed", "GITHUB_INSTALLATION_REMOVED");
        });
        throw new BoardError("BOARD_GITHUB_ACCOUNT_INACTIVE");
      }
      if (error.kind === "forbidden") throw new BoardError("BOARD_GITHUB_ACCOUNT_INACTIVE");
      throw providerError(error);
    }
  }

  /** Removes the connection here only; it never uninstalls the app on GitHub.
   *  Since GitHub imports were removed (docs/design/board-github-imports-removed.md,
   *  PR 5a) no binding holds an account, so nothing refuses it. */
  async disconnect(ctx: RequestContext, accountId: string, request: BoardAuditRequest): Promise<void> {
    requireGitHubManager(ctx);
    await this.deps.uow.run(async (tx) => {
      if (!await liveGitHubManager(tx, ctx)) throw new BoardError("BOARD_FORBIDDEN");
      // PRLINK-10: automatic pull-request links end with the account; their
      // pull requests stay on the board as they were.
      await tx.bindings.releasePullRequestLinks(ctx.organizationId, accountId);
      const removed = await tx.accounts.delete(ctx.organizationId, accountId);
      if (!removed) throw new BoardError("BOARD_GITHUB_ACCOUNT_NOT_FOUND");
      await tx.audit.insert({
        id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id,
        actorRole: ctx.member.role, action: AUDIT_ACTIONS.BoardGitHubAccountDisconnect, targetType: "github_account", targetId: removed.id,
        metadata: principalAuditMetadata(ctx, { installationId: removed.installationId }), ipAddress: request.ipAddress, userAgent: request.userAgent,
      });
    });
  }

  private async account(ctx: RequestContext, accountId: string): Promise<GitHubAccountRecord> {
    const account = await this.deps.accounts.find(ctx.organizationId, accountId);
    if (!account) throw new BoardError("BOARD_GITHUB_ACCOUNT_NOT_FOUND");
    return account;
  }

  private github(): GitHubAppPort {
    if (!this.deps.github) throw new BoardError("BOARD_GITHUB_DISABLED");
    return this.deps.github;
  }
}
