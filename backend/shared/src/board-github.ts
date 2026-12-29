// Wire contract for the optional GitHub integration: account connection
// (docs/design/board-github.md § G1 contract), board imports (§ G2 contract)
// and imported issues (§ G-UI contract). Shared by the backend presenters
// and the frontend model.

export const GITHUB_ACCOUNT_LIMIT = 50;
export const GITHUB_ACCOUNT_PAGE_SIZE = 50;

export type GitHubAccountType = "User" | "Organization";
export type GitHubAccountStatus = "active" | "suspended" | "removed" | "unreachable";
export type GitHubRepositorySelection = "all" | "selected";
export type GitHubPermissionLevel = "none" | "read" | "write";

/** The read-only permissions the Board integration requests. */
export interface GitHubAccountPermissions {
  issues: GitHubPermissionLevel;
  pullRequests: GitHubPermissionLevel;
  checks: GitHubPermissionLevel;
  statuses: GitHubPermissionLevel;
  metadata: GitHubPermissionLevel;
}

/** The permissions the Board integration requests, all read-only. */
export const GITHUB_REQUIRED_PERMISSIONS = ["issues", "pullRequests", "checks", "statuses", "metadata"] as const satisfies ReadonlyArray<keyof GitHubAccountPermissions>;

export interface GitHubAccount {
  id: string;
  login: string;
  accountType: GitHubAccountType;
  installationId: number;
  repositorySelection: GitHubRepositorySelection;
  status: GitHubAccountStatus;
  permissions: GitHubAccountPermissions;
  /** Requested permissions this installation hasn't granted. */
  missingPermissions: Array<keyof GitHubAccountPermissions>;
  /** The account's GitHub page. */
  htmlUrl: string;
  /** Where the installation's repository access is managed on GitHub. */
  manageUrl: string;
  connectedAt: string;
  /** The last time GitHub confirmed the installation. */
  verifiedAt: string;
  /** Why the last Check now didn't confirm it, when it didn't. */
  lastErrorCode: string | null;
}

export interface GitHubAccountPage {
  /** False while the deployment has no GitHub App configured. */
  enabled: boolean;
  items: GitHubAccount[];
  nextCursor: string | null;
}

export interface GitHubRepository {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  archived: boolean;
  htmlUrl: string;
}

export interface GitHubRepositoryPage {
  items: GitHubRepository[];
  totalCount: number;
  nextPage: number | null;
}

export type GitHubConnectReturn = "settings";

export interface GitHubConnectRequest {
  returnTo: GitHubConnectReturn;
}

export interface GitHubConnectStart {
  flowId: string;
  /** Open in the same tab. */
  authorizeUrl: string;
}

export type GitHubConnectStatus = "pending" | "finishing" | "completed" | "requested" | "canceled" | "expired" | "failed";

export type GitHubConnectErrorCode =
  | "GITHUB_CONNECT_EXPIRED"
  | "GITHUB_CONNECT_IDENTITY_CHANGED"
  | "GITHUB_CONNECT_FORBIDDEN"
  | "GITHUB_AUTHORIZATION_FAILED"
  | "GITHUB_INSTALLATION_NOT_ACCESSIBLE"
  | "GITHUB_APP_MISMATCH"
  | "GITHUB_ACCOUNT_LIMIT"
  | "GITHUB_UNAVAILABLE"
  | "GITHUB_RATE_LIMITED";

export interface GitHubConnectFlow {
  id: string;
  status: GitHubConnectStatus;
  errorCode: GitHubConnectErrorCode | null;
  accountId: string | null;
}

// ---------------------------------------------------------------------------
// G2: board imports.

/** Bindings (one per repository) a board may hold. */
export const GITHUB_BINDING_LIMIT = 20;

export type GitHubIssueStateFilter = "all" | "open";
/** `pull_requests` links the repository's pull requests to board issues by
 *  key and imports no issues (docs/design/board-github-pr-links.md). */
export type GitHubBindingMode = "import_once" | "continuous" | "pull_requests";
export type GitHubBindingStatus = "queued" | "importing" | "complete" | "partial" | "paused" | "failed" | "unlinked" | "removing";
/** G3c: `manual` is a manager's Pause sync. */
export type GitHubBindingPauseReason = "billing" | "access" | "archived" | "manual";

export interface GitHubBinding {
  id: string;
  boardId: string;
  /** Null once an unlinked binding's account was disconnected. */
  accountId: string | null;
  accountLogin: string | null;
  repository: { id: number; fullName: string; private: boolean; htmlUrl: string };
  // Since imports were removed (docs/design/board-github-imports-removed.md,
  // PR 5b), `mode` is always `pull_requests`, `status` never `importing`,
  // `partial` or `failed`, and `pauseReason` only `access`.
  mode: GitHubBindingMode;
  status: GitHubBindingStatus;
  pauseReason: GitHubBindingPauseReason | null;
  lastErrorCode: string | null;
  generation: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface GitHubBindingList {
  items: GitHubBinding[];
}

/** The families an import copies, and those it never does. */
export const GITHUB_COPIED_FAMILIES = ["issues", "comments", "labels", "milestones", "assignees"] as const;
export const GITHUB_NOT_COPIED_FAMILIES = ["pull_requests", "embedded_images", "reactions", "timeline", "projects"] as const;

export interface GitHubImportPreviewRequest {
  accountId: string;
  repositoryId: number;
  issueState: GitHubIssueStateFilter;
  /** `pull_requests` previews a pull-request link: no issues are copied, and
   *  the repository need not have issues enabled. Omitted, an issue import. */
  mode?: GitHubBindingMode;
}

/** What a pull-request link copies to the board, and what it never does. */
export const GITHUB_PULL_REQUEST_LINK_COPIED = ["pull_requests"] as const;
export const GITHUB_PULL_REQUEST_LINK_NOT_COPIED = ["issues", "comments", "pull_request_bodies", "diffs", "reactions"] as const;

export interface GitHubImportPreview {
  board: { id: string; name: string; readMode: "open" | "restricted" };
  account: { id: string; login: string; status: GitHubAccountStatus };
  repository: { id: number; fullName: string; private: boolean; archived: boolean; htmlUrl: string };
  /** Who will be able to read the copies. */
  audience: {
    readMode: "open" | "restricted";
    readers: { owners: number; admins: number; editors: number; viewers: number };
    groups: Array<{ id: string; name: string }>;
  };
  families: { copied: string[]; notCopied: string[] };
  existingBinding: GitHubBinding | null;
  /** Issues removed from this board earlier, which the import will skip. */
  exclusions: number;
  boardIssuesRemaining: number;
  /** Start refuses a changed preview (409 BOARD_GITHUB_PREVIEW_CHANGED). */
  previewDigest: string;
  /** G3: Keep synchronized is offered (the deployment has a webhook secret). */
  syncAvailable: boolean;
}

export interface GitHubImportStartRequest extends GitHubImportPreviewRequest {
  previewDigest: string;
  /** G3b: `continuous` keeps the copies synchronized after the snapshot;
   *  it needs the deployment's webhook secret. Defaults to `import_once`. */
  mode?: GitHubBindingMode;
  /** The administrator authorizes copying to the previewed audience. */
  audienceAcknowledged: true;
  /** Clears earlier removals so those issues are copied again. */
  clearExclusions: boolean;
}

export interface GitHubImportStart {
  binding: GitHubBinding;
  /** Null for a pull-request link, which queues no import. */
  jobId: string | null;
}

/** G2e: what unlinking does with the binding's copies. */
export type GitHubUnlinkCopies = "retain" | "delete";

// ---------------------------------------------------------------------------
// P1b: linked pull requests (board-work-tracking.md § 3.10).

export type BoardPrCoverage = "complete" | "partial" | "denied" | "unknown";
export type BoardPrState = "draft" | "open" | "merged" | "closed";
export type BoardChecksRollup = "none" | "passing" | "pending" | "failing" | "unknown";

/** A board issue's linked pull requests, in one line (null without pull request tracking). */
export interface BoardIssuePullRequests {
  total: number;
  open: number;
  draft: number;
  merged: number;
  closed: number;
  /** Linked pull requests whose checks are failing. */
  failingChecks: number;
  /** Open, non-draft, with pending review requests and no approval. */
  awaitingReview: number;
  linkedOutsideScope: boolean;
  linkedNotLoaded: boolean;
  /** Some linked pull requests are hidden from this board's readers (quarantine, G3). */
  someUnavailable: boolean;
  /** The links read's coverage; `unknown` until first read. */
  coverage: BoardPrCoverage;
}

export interface BoardPullRequestFamily {
  coverage: "complete" | "partial" | "denied";
  verifiedAt: string;
}

export interface BoardPullRequest {
  id: string;
  number: number;
  title: string;
  htmlUrl: string;
  state: BoardPrState;
  headLabel: string;
  baseRef: string;
  /** The commit the checks describe. */
  headSha: string;
  /** GitHub attribution (ID and login); never matched to members. */
  author: { id: number | null; login: string } | null;
  mergedBy: { id: number | null; login: string } | null;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  closedAt: string | null;
  commits: number | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  mergeableState: string;
  closes: boolean;
  mentions: boolean;
  reviews: {
    approvals: number;
    changesRequested: number;
    pendingRequests: number;
    truncated: boolean;
    reviewers: Array<{ key: string; login: string; state: string; previousState: string | null; submittedAt: string | null }>;
  };
  checks: {
    rollup: BoardChecksRollup;
    total: number;
    failing: number;
    truncated: boolean;
    items: Array<{ key: string; name: string; appSlug: string | null; status: string; conclusion: string | null; detailsUrl: string | null; completedAt: string | null }>;
  };
  truncatedFields: string[];
  freshness: Partial<Record<"pr" | "reviews" | "checks" | "statuses", BoardPullRequestFamily>>;
}

export interface BoardIssuePullRequestList {
  items: BoardPullRequest[];
  /** G3d: pull requests whose repository's GitHub access was lost are left out. */
  someUnavailable: boolean;
  linksTruncated: boolean;
  linkedOutsideScope: boolean;
  linkedNotLoaded: boolean;
  coverage: BoardPrCoverage;
}

/** Hide pull request: content-free, since the row is gone. */
export interface BoardPullRequestHideResult {
  repositoryId: number;
  nodeId: string;
  hiddenAt: string;
  affectedIssueIds: string[];
  /** False once a later re-import acknowledgement cleared the hide. */
  hiddenNow: boolean;
}
