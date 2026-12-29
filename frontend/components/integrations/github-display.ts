// Display wording for the GitHub integration's views (docs/design/board-github.md
// § Postgrip UI acceptance). Pure formatting; no data access.
import type { GitHubAccount, GitHubAccountPermissions, GitHubAccountStatus, GitHubConnectErrorCode } from "@filestor/shared/board-github";
import type { BadgeTone } from "@/components/ui/badge";
import { formatDate, formatTimeAgo } from "@/lib/format";

export const GITHUB_STATUS: Record<GitHubAccountStatus, { label: string; tone: BadgeTone }> = {
  active: { label: "Active", tone: "success" },
  suspended: { label: "Suspended", tone: "warning" },
  removed: { label: "Removed", tone: "danger" },
  unreachable: { label: "Unreachable", tone: "neutral" },
};

export const GITHUB_PERMISSION_LABELS: Record<keyof GitHubAccountPermissions, string> = {
  issues: "Issues",
  pullRequests: "Pull requests",
  checks: "Checks",
  statuses: "Commit statuses",
  metadata: "Metadata",
};

/** Repository access as a list row states it; unknown is never zero. */
export function githubAccessText(account: GitHubAccount): string {
  if (account.status === "removed") return "No access";
  if (account.status !== "active") return "Access unknown";
  return account.repositorySelection === "all" ? "All repositories" : "Selected repositories";
}

export function githubVerifiedText(account: GitHubAccount, now: number = Date.now()): string {
  if (account.status === "removed") return `Installation removed on GitHub · last verified ${formatDate(account.verifiedAt)}`;
  if (account.status === "unreachable") return `Couldn't verify · last verified ${formatDate(account.verifiedAt)}`;
  return `Verified ${formatTimeAgo(account.verifiedAt, now)}`;
}

/** A finished connect flow's failure, as the return page explains it. */
export const GITHUB_CONNECT_ERRORS: Record<GitHubConnectErrorCode, { title: string; detail: string }> = {
  GITHUB_CONNECT_EXPIRED: { title: "This connection link expired", detail: "Links last 10 minutes and belong to one person and workspace." },
  GITHUB_CONNECT_IDENTITY_CHANGED: { title: "This connection belongs to another session", detail: "It was started by another person or in another workspace. Start again here." },
  GITHUB_CONNECT_FORBIDDEN: { title: "Only workspace admins and owners can connect GitHub", detail: "Your role changed before the connection finished. Nothing changed." },
  GITHUB_AUTHORIZATION_FAILED: { title: "GitHub didn't confirm who installed the app", detail: "Start again and approve the request on GitHub." },
  GITHUB_INSTALLATION_NOT_ACCESSIBLE: { title: "Your GitHub account can't reach that installation", detail: "Start again with a GitHub account that can manage it." },
  GITHUB_APP_MISMATCH: { title: "That installation belongs to another GitHub App", detail: "Start again and install Filestor's app." },
  GITHUB_ACCOUNT_LIMIT: { title: "This workspace has 50 GitHub accounts", detail: "Disconnect one before connecting another." },
  GITHUB_UNAVAILABLE: { title: "GitHub didn't answer", detail: "Nothing changed. Start again in a moment." },
  GITHUB_RATE_LIMITED: { title: "GitHub is limiting requests", detail: "Nothing changed. Start again later." },
};

/** A refused or failed request, by its error code. */
export function githubRequestErrorText(code: string | null): string {
  switch (code) {
    case "BOARD_GITHUB_DISABLED": return "GitHub isn't set up for this Filestor deployment.";
    case "BOARD_GITHUB_RATE_LIMITED": return "GitHub is limiting requests. Try again later.";
    case "BOARD_GITHUB_UNAVAILABLE": return "GitHub didn't answer. Try again shortly.";
    case "BOARD_GITHUB_ACCOUNT_INACTIVE": return "This installation is suspended or removed on GitHub.";
    case "BOARD_GITHUB_ACCOUNT_NOT_FOUND": return "This GitHub account isn't connected any more.";
    case "BOARD_FORBIDDEN": return "Only workspace admins and owners manage GitHub accounts.";
    case "NETWORK": return "Couldn't reach Filestor. Check your connection and try again.";
    default: return "Something went wrong. Try again.";
  }
}
