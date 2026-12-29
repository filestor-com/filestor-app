// Pure helpers shared by the GitHub account use cases
// (docs/design/board-github.md § G1 contract).
import { isManagerRole } from "@filestor/shared/permissions";
import { BoardError } from "./board-errors";
import type { GitHubInstallation, GitHubInstallationFacts, GitHubTransaction } from "./board-github-ports";
import type { RequestContext } from "./request-context";

/** What an installation read confirms, as stored on the account. */
export function installationFacts(installation: GitHubInstallation, verifiedAt: Date): GitHubInstallationFacts {
  return {
    installationId: installation.id,
    githubAccountId: installation.account.id,
    login: installation.account.login,
    accountType: installation.account.type,
    repositorySelection: installation.repositorySelection,
    permissions: { ...installation.permissions },
    status: installation.suspendedAt ? "suspended" : "active",
    verifiedAt,
  };
}

/** Workspace admins and owners manage GitHub accounts. */
export function requireGitHubManager(ctx: RequestContext): void {
  if (!isManagerRole(ctx.member.role)) throw new BoardError("BOARD_FORBIDDEN");
}

/** The same check against the live role, inside a mutation's transaction. */
export async function liveGitHubManager(tx: GitHubTransaction, ctx: RequestContext): Promise<boolean> {
  return isManagerRole(await tx.members.findMemberRole(ctx.organizationId, ctx.user.id));
}
