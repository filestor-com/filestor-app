// GitHub integration DTOs (docs/design/board-github.md § G1 contract). Pure
// domain → DTO mapping; links are built from stored IDs and logins only.
import {
  GITHUB_REQUIRED_PERMISSIONS,
  type GitHubAccount, type GitHubAccountPage, type GitHubAccountPermissions, type GitHubConnectFlow, type GitHubConnectStart,
  type GitHubRepositoryPage,
} from "@filestor/shared/board-github";
import type {
  GitHubAccountRecord, GitHubConnectFlowRecord, GitHubRepositoryPage as GitHubRepositoryPageRecord,
} from "../../services/board-github-ports";
import type { GitHubAccountPageResult } from "../../services/board-github-account.service";

export function toGitHubAccountDto(account: GitHubAccountRecord): GitHubAccount {
  const login = encodeURIComponent(account.login);
  const permissions: GitHubAccountPermissions = { ...account.permissions };
  return {
    id: account.id,
    login: account.login,
    accountType: account.accountType,
    installationId: account.installationId,
    repositorySelection: account.repositorySelection,
    status: account.status,
    permissions,
    missingPermissions: GITHUB_REQUIRED_PERMISSIONS.filter((name) => permissions[name] === "none"),
    htmlUrl: `https://github.com/${login}`,
    manageUrl: account.accountType === "Organization"
      ? `https://github.com/organizations/${login}/settings/installations/${account.installationId}`
      : `https://github.com/settings/installations/${account.installationId}`,
    connectedAt: account.connectedAt.toISOString(),
    verifiedAt: account.verifiedAt.toISOString(),
    lastErrorCode: account.lastErrorCode,
  };
}

export function toGitHubAccountPageDto(page: GitHubAccountPageResult): GitHubAccountPage {
  return { enabled: page.enabled, items: page.items.map(toGitHubAccountDto), nextCursor: page.nextCursor };
}

export function toGitHubRepositoryPageDto(page: GitHubRepositoryPageRecord): GitHubRepositoryPage {
  return {
    items: page.repositories.map((r) => ({ id: r.id, name: r.name, fullName: r.fullName, private: r.private, archived: r.archived, htmlUrl: r.htmlUrl })),
    totalCount: page.totalCount,
    nextPage: page.nextPage,
  };
}

export function toGitHubConnectStartDto(start: { flowId: string; authorizeUrl: string }): GitHubConnectStart {
  return { flowId: start.flowId, authorizeUrl: start.authorizeUrl };
}

export function toGitHubConnectFlowDto(flow: GitHubConnectFlowRecord): GitHubConnectFlow {
  return { id: flow.id, status: flow.status, errorCode: flow.errorCode, accountId: flow.accountId };
}

