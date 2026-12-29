// Ports for the optional GitHub integration (docs/design/board-github.md
// § G1 contract, § G2 contract). The GitHub services own these; `GitHubAppClient` is the
// transport adapter that implements `GitHubAppPort`.

import type { BoardFileJobCheckpoints } from "./board-job-ports";
import { GITHUB_REQUIRED_PERMISSIONS } from "@filestor/shared/board-github";
import type {
  GitHubAccountStatus, GitHubBindingMode, GitHubBindingPauseReason, GitHubBindingStatus, GitHubConnectErrorCode, GitHubConnectReturn,
  GitHubConnectStatus, GitHubPermissionLevel,
} from "@filestor/shared/board-github";
import type { UnitOfWork } from "./unit-of-work";
import type { BoardJobRepository } from "./board-job-ports";
import type { BoardStateCode } from "@filestor/shared/boards";
import type { BoardAuditWriter, BoardCatalogTransaction, BoardTransaction } from "./board-ports";

export type { GitHubPermissionLevel };
export { GITHUB_REQUIRED_PERMISSIONS };
export type GitHubPermissionName = typeof GITHUB_REQUIRED_PERMISSIONS[number];

export interface GitHubInstallation {
  id: number;
  appId: number;
  account: { id: number; login: string; type: "User" | "Organization" };
  repositorySelection: "all" | "selected";
  permissions: Record<GitHubPermissionName, GitHubPermissionLevel>;
  suspendedAt: string | null;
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
  repositories: GitHubRepository[];
  totalCount: number;
  /** The next page number, or null after the last one. */
  nextPage: number | null;
}

/** Transport for the deployment's one GitHub App. No host, URL or path is
 *  ever taken from a request or a GitHub payload. */
/** A repository addressed by its stable ID (§ G2 contract). */
export interface GitHubRepositoryDetail extends GitHubRepository {
  nodeId: string;
  ownerLogin: string;
  hasIssues: boolean;
}

export interface GitHubUserRef {
  id: number;
  login: string;
}

/** A page of a list, and the opaque token of the next one (null at the end). */
export interface GitHubListPage<T> {
  items: T[];
  next: string | null;
}

// ---------------------------------------------------------------------------
// P1a: linked pull request reads (board-work-tracking.md § 3.8a).

/** A conditional read: GitHub said the page hasn't changed (304). */
export interface GitHubNotModified {
  notModified: true;
}

/** A read with its validator, for the next conditional request. */
export interface GitHubValidated<T> {
  notModified: false;
  value: T;
  etag: string | null;
}

export interface GitHubPullRequest {
  id: number;
  nodeId: string;
  number: number;
  title: string;
  htmlUrl: string;
  state: "open" | "closed";
  draft: boolean;
  mergedAt: Date | null;
  headLabel: string;
  headSha: string;
  baseRef: string;
  baseRepositoryId: number;
  author: GitHubUserRef | null;
  mergedBy: GitHubUserRef | null;
  commits: number | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  /** GitHub's raw value; the service closes the set. */
  mergeableState: string | null;
  requestedReviewers: GitHubUserRef[];
  requestedTeams: Array<{ slug: string }>;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
}

export interface GitHubReview {
  id: number;
  author: GitHubUserRef | null;
  /** Raw: APPROVED, CHANGES_REQUESTED, DISMISSED, COMMENTED, PENDING… */
  state: string;
  submittedAt: Date | null;
}

export interface GitHubCheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  appSlug: string | null;
  detailsUrl: string | null;
  completedAt: Date | null;
}

export interface GitHubCommitStatus {
  context: string;
  state: string;
  targetUrl: string | null;
}

/** A page of a list that also reports GitHub's total. */
export interface GitHubCountedPage<T> extends GitHubListPage<T> {
  totalCount: number;
}

/** P2b-3: a pull request as the repository's listing gives it. */
export interface GitHubPullRequestSummary {
  nodeId: string;
  number: number;
  state: "open" | "closed";
  draft: boolean;
  mergedAt: Date | null;
  headSha: string;
  updatedAt: Date;
}

export interface GitHubAppPort {
  /** The app's numeric ID, to check that an installation belongs to it. */
  readonly appId: number;
  /** The same-tab installation URL for a connect flow's state value. */
  installUrl(state: string): string;
  getInstallation(installationId: number, signal?: AbortSignal): Promise<GitHubInstallation>;
  /** Exchanges a user-authorization code for a short-lived user token. */
  exchangeUserCode(code: string, signal?: AbortSignal): Promise<string>;
  /** The installation IDs of this app that the token's user can access. */
  listUserInstallationIds(userToken: string, signal?: AbortSignal): Promise<Set<number>>;
  /** Revokes a user token; failures are swallowed (best effort). */
  revokeUserToken(userToken: string): Promise<void>;
  listInstallationRepositories(installationId: number, page: number, signal?: AbortSignal): Promise<GitHubRepositoryPage>;
  /** G2: one repository by stable ID, with the installation's token. */
  getRepository(installationId: number, repositoryId: number, signal?: AbortSignal): Promise<GitHubRepositoryDetail>;
  // P1a: linked pull requests. An `etag` makes the read conditional.
  getPullRequest(installationId: number, repositoryId: number, number: number, etag?: string | null, signal?: AbortSignal): Promise<GitHubValidated<GitHubPullRequest> | GitHubNotModified>;
  listPullRequestReviews(installationId: number, repositoryId: number, number: number, page: string | null, etag?: string | null, signal?: AbortSignal): Promise<GitHubValidated<GitHubListPage<GitHubReview>> | GitHubNotModified>;
  listCheckRuns(installationId: number, repositoryId: number, sha: string, page: string | null, etag?: string | null, signal?: AbortSignal): Promise<GitHubValidated<GitHubCountedPage<GitHubCheckRun>> | GitHubNotModified>;
  listCommitStatuses(installationId: number, repositoryId: number, sha: string, page: string | null, etag?: string | null, signal?: AbortSignal): Promise<GitHubValidated<GitHubCountedPage<GitHubCommitStatus>> | GitHubNotModified>;
  /** P2b-3: the repository's pull requests, most recently updated first
   *  (`state=all&sort=updated&direction=desc`), 100 a page. */
  listPullRequestsUpdated(installationId: number, repositoryId: number, page: string | null, etag?: string | null, signal?: AbortSignal): Promise<GitHubValidated<GitHubListPage<GitHubPullRequestSummary>> | GitHubNotModified>;
}

export type GitHubProviderErrorKind =
  | "unavailable"
  | "rate_limited"
  | "not_found"
  | "unauthorized"
  | "forbidden"
  | "authorization_failed"
  | "invalid_response";

/** A typed GitHub failure. Messages never include tokens, codes or bodies. */
export class GitHubProviderError extends Error {
  constructor(
    readonly kind: GitHubProviderErrorKind,
    readonly status: number | null = null,
    /** For `rate_limited`: when GitHub said to try again. */
    readonly retryAt: Date | null = null,
  ) {
    super(`GitHub request failed: ${kind}${status === null ? "" : ` (${status})`}`);
    this.name = "GitHubProviderError";
  }
}

// ---------------------------------------------------------------------------
// G1b records: connected accounts and connect flows.

export interface GitHubAccountRecord {
  id: string;
  organizationId: string;
  installationId: number;
  githubAccountId: number;
  login: string;
  accountType: "User" | "Organization";
  repositorySelection: "all" | "selected";
  permissions: Record<GitHubPermissionName, GitHubPermissionLevel>;
  status: GitHubAccountStatus;
  lastErrorCode: string | null;
  connectedAt: Date;
  verifiedAt: Date;
  /** G2: GitHub's rate reset for the installation, persisted by imports. */
  rateLimitedUntil: Date | null;
}

/** Facts GitHub confirmed about an installation, at `verifiedAt`. */
export interface GitHubInstallationFacts {
  installationId: number;
  githubAccountId: number;
  login: string;
  accountType: "User" | "Organization";
  repositorySelection: "all" | "selected";
  permissions: Record<GitHubPermissionName, GitHubPermissionLevel>;
  status: "active" | "suspended";
  verifiedAt: Date;
}

export interface GitHubAccountCursor {
  login: string;
  id: string;
}

export interface GitHubAccountRepository {
  /** Serializes account connects in a workspace until the transaction ends,
   *  so the account limit holds under concurrent connects. */
  lockOrganization(organizationId: string): Promise<void>;
  list(organizationId: string, after: GitHubAccountCursor | null, limit: number): Promise<GitHubAccountRecord[]>;
  find(organizationId: string, accountId: string): Promise<GitHubAccountRecord | null>;
  /** The account's row lock (`FOR UPDATE`), with its current status. */
  lock(organizationId: string, accountId: string): Promise<GitHubAccountRecord | null>;
  findByInstallation(organizationId: string, installationId: number): Promise<GitHubAccountRecord | null>;
  count(organizationId: string): Promise<number>;
  /** Inserts the account, or refreshes the facts of the one already
   *  connected to this installation; either way it is active again. */
  upsert(organizationId: string, facts: GitHubInstallationFacts, connectedByUserId: string): Promise<GitHubAccountRecord>;
  /** Records a Check now that GitHub answered. */
  verify(organizationId: string, accountId: string, facts: GitHubInstallationFacts): Promise<GitHubAccountRecord | null>;
  /** Records a Check now that didn't confirm the installation; the last
   *  verified time is kept. */
  markUnverified(organizationId: string, accountId: string, status: "removed" | "unreachable" | "suspended", errorCode: string): Promise<GitHubAccountRecord | null>;
  delete(organizationId: string, accountId: string): Promise<GitHubAccountRecord | null>;
  /** G2: records GitHub's rate reset; an earlier time never replaces a later one. */
  setRateLimitedUntil(organizationId: string, accountId: string, until: Date): Promise<void>;
  /** P2b-5: spends `cost` requests of the installation's hourly P2 budget,
   *  atomically; a window older than an hour starts again. Nothing is spent
   *  when it doesn't fit. */
  spendP2Budget(organizationId: string, accountId: string, cost: number, limit: number): Promise<{ allowed: boolean; resetsAt: Date }>;
}

export interface GitHubConnectFlowRecord {
  id: string;
  organizationId: string;
  userId: string;
  returnTo: GitHubConnectReturn;
  status: GitHubConnectStatus;
  errorCode: GitHubConnectErrorCode | null;
  accountId: string | null;
  expiresAt: Date;
}

export interface GitHubConnectFlowRepository {
  insert(flow: { id: string; organizationId: string; userId: string; stateHash: string; returnTo: GitHubConnectReturn; expiresAt: Date }): Promise<void>;
  findByStateHash(stateHash: string): Promise<GitHubConnectFlowRecord | null>;
  find(flowId: string): Promise<GitHubConnectFlowRecord | null>;
  /** pending → finishing, once: false when another callback already took it. */
  claim(flowId: string): Promise<boolean>;
  /** Ends the flow only while it is still `from`; false otherwise. A flow
   *  one callback claimed can't be ended by a request that never claimed it. */
  finish(flowId: string, from: "pending" | "finishing", outcome: { status: Exclude<GitHubConnectStatus, "pending" | "finishing">; errorCode?: GitHubConnectErrorCode | null; accountId?: string | null }): Promise<boolean>;
  /** Deletes flows that ended or expired before `before`. */
  prune(before: Date): Promise<number>;
}

export interface GitHubTransaction {
  accounts: GitHubAccountRepository;
  flows: GitHubConnectFlowRepository;
  /** The actor's live workspace role, for the recheck inside a mutation. */
  members: { findMemberRole(organizationId: string, userId: string): Promise<string | null> };
  audit: BoardAuditWriter;
  /** PRLINK-10: disconnect ends the account's pull-request links. */
  bindings: Pick<GitHubBindingRepository, "releasePullRequestLinks">;
}

export type GitHubUnitOfWork = UnitOfWork<GitHubTransaction>;

// ---------------------------------------------------------------------------
// G2: board bindings (§ G2 contract, Records). The import, issue sync, links
// and release job kinds went with imports; migration 0086 deleted their
// leftover rows (docs/design/board-github-imports-removed.md, PR 5b).

/** G2e: the J1 job that deletes an unlinked binding's pull requests, then the binding. */
export const GITHUB_UNLINK_JOB_KIND = "board.github_unlink";
export const GITHUB_UNLINK_JOB_VERSION = 1;

export interface GitHubImportJobPayload {
  bindingId: string;
  /** The binding generation the job was enqueued for, as a decimal string. */
  generation: string;
}

/** What a binding can still be since imports were removed
 *  (docs/design/board-github-imports-removed.md, PR 5b; migration 0086):
 *  a pull-request link, never mid-import, partial or failed, and paused only
 *  when its account lost access to the repository. The wire keeps the wider
 *  unions until the SDK re-pins `BoardGitHubBinding`. */
export type GitHubLinkMode = Extract<GitHubBindingMode, "pull_requests">;
export type GitHubLinkStatus = Exclude<GitHubBindingStatus, "importing" | "partial" | "failed">;
export type GitHubLinkPauseReason = Extract<GitHubBindingPauseReason, "access">;

export interface GitHubBindingRecord {
  id: string;
  organizationId: string;
  boardId: string;
  accountId: string | null;
  /** The account's login, while the account is connected. */
  accountLogin: string | null;
  repositoryId: number;
  repositoryNodeId: string;
  repositoryFullName: string;
  repositoryPrivate: boolean;
  mode: GitHubLinkMode;
  status: GitHubLinkStatus;
  pauseReason: GitHubLinkPauseReason | null;
  lastErrorCode: string | null;
  generation: bigint;
  startedAt: Date;
  finishedAt: Date | null;
  /** P2b-3: where the last pull request listing started, and its first page's validator. */
  prReconciledThrough: Date | null;
  prListEtag: string | null;
}

/** What a pull request reconciliation records on its binding (generation-fenced). */
export interface GitHubSyncState {
  prReconciledThrough?: Date;
  prListEtag?: string | null;
}

/** What Start records about the pull-request link it starts. */
export interface GitHubBindingStart {
  accountId: string;
  repositoryId: number;
  repositoryNodeId: string;
  repositoryFullName: string;
  repositoryPrivate: boolean;
  /** Null for a link a pull request event created (PRLINK-10), which no one started. */
  startedByUserId: string | null;
}

export interface GitHubBindingRepository {
  listForBoard(organizationId: string, boardId: string): Promise<GitHubBindingRecord[]>;
  /** G3a: the account's bindings of these repositories that aren't unlinked or being removed. */
  listLiveForAccountRepositories(organizationId: string, accountId: string, repositoryIds: readonly number[]): Promise<GitHubBindingRecord[]>;
  find(organizationId: string, boardId: string, bindingId: string): Promise<GitHubBindingRecord | null>;
  /** The board's binding for the repository that isn't unlinked. */
  findLive(organizationId: string, boardId: string, repositoryId: number): Promise<GitHubBindingRecord | null>;
  countLive(organizationId: string, boardId: string): Promise<number>;
  /** A new binding, queued at generation 1. */
  create(organizationId: string, boardId: string, bindingId: string, start: GitHubBindingStart): Promise<GitHubBindingRecord>;
  /** Starts an existing link again: the next generation, queued, with its
   *  pause, error and finish cleared. */
  restart(organizationId: string, bindingId: string, start: GitHubBindingStart): Promise<GitHubBindingRecord>;

  // G2c: run state, each applied only while the binding is still at
  // `generation` and not unlinked or being removed; false otherwise.
  findById(organizationId: string, bindingId: string): Promise<GitHubBindingRecord | null>;
  /** PRLINK-10: the workspace's board with this key (keys are unique per
   *  workspace), if it isn't archived. */
  findActiveBoardByKey(organizationId: string, key: string): Promise<{ id: string } | null>;
  /** PRLINK L2: the workspace's complete pull-request links of a
   *  repository, by ID after `after`. */
  listPullRequestLinksForRepository(organizationId: string, repositoryId: number, after: string | null, limit: number): Promise<GitHubBindingRecord[]>;
  /** Locks the binding row for the rest of the transaction. */
  lockById(organizationId: string, bindingId: string): Promise<GitHubBindingRecord | null>;
  /** G3d: the account lost access to the repository. */
  pause(organizationId: string, bindingId: string, generation: bigint, reason: GitHubLinkPauseReason, errorCode: string): Promise<boolean>;
  /** P2b-3: where the last pull request listing started, and its validator. */
  setSyncState(organizationId: string, bindingId: string, generation: bigint, state: GitHubSyncState): Promise<boolean>;
  /** `complete`, with finished-at set. */
  finish(organizationId: string, bindingId: string, generation: bigint): Promise<boolean>;
  /** FIX-89: `complete` again, pause and error cleared, only while still
   *  paused for access at this generation (docs/design/board-github-access-resume.md). */
  resumeFromAccessPause(organizationId: string, bindingId: string, generation: bigint): Promise<boolean>;

  // G2e: unlink, and PRLINK-10's disconnect.
  /** Ends the binding's runs (the next generation) as `unlinked` or
   *  `removing`, with finished-at set. */
  /** `accessLost` records `BOARD_GITHUB_ACCESS_LOST`, which keeps its pull requests withheld (G3d). */
  unlink(organizationId: string, bindingId: string, status: "unlinked" | "removing", accessLost?: boolean): Promise<GitHubBindingRecord>;
  deleteBinding(organizationId: string, bindingId: string): Promise<void>;
  /** PRLINK-10: ends the account's live pull-request links (as `unlinked`); returns how many. */
  releasePullRequestLinks(organizationId: string, accountId: string): Promise<number>;
}

// ---------------------------------------------------------------------------
// P1b-1: linked pull requests (board-work-tracking.md § 3.8b).

export type PrFamilyName = "pr" | "reviews" | "checks" | "statuses";
export interface PrFamilyRecord {
  coverage: "complete" | "partial" | "denied";
  verifiedAt: string;
  readStartedAt: string;
  /** P2b-8 (§ 3.3): a validator per page of a family read completely
   *  (reviews, checks and statuses), first page first. */
  pages?: PrPageValidator[];
  /** P2b-8: items on the last page; a full one (100) may have grown a page. */
  lastPageItems?: number;
}

/** One page's validator: the page token the client read it with (null for
 *  the first page) and its etag. */
export interface PrPageValidator {
  page: string | null;
  etag: string;
}

/** P2b-8: what a refresh re-reads conditionally against. */
export type PullRequestValidators = Pick<StoredPullRequest, "headSha" | "sourceUpdatedAt" | "family">;
export type PrFamilies = Partial<Record<PrFamilyName, PrFamilyRecord>>;

/** P2b-6: an open pull request's checks, as reconciliation re-reads them. */
export interface PullRequestRecheck {
  id: string;
  boardId: string;
  repositoryId: number;
  headSha: string;
  family: PrFamilies;
}

export interface StoredPullRequest {
  id: string;
  bindingId: string;
  repositoryId: number;
  nodeId: string;
  number: number;
  /** FIX-17: the stored state, so a refresh can tell that it changed. */
  state: PullRequestWrite["state"];
  headSha: string;
  /** P2b-8: GitHub's `updated_at` when last stored. */
  sourceUpdatedAt: Date;
  family: PrFamilies;
  /** The last known rollups, kept when a later read of their family is denied (§ 3.6). */
  approvals: number;
  changesRequested: number;
  pendingRequests: number;
  reviewersTruncated: boolean;
  checksRollup: PullRequestWrite["checksRollup"];
  checksTotal: number;
  checksFailing: number;
  checksTruncated: boolean;
  truncatedFields: string[];
}

export interface PullRequestWrite {
  bindingId: string;
  repositoryId: number;
  nodeId: string;
  number: number;
  title: string;
  htmlUrl: string;
  state: "draft" | "open" | "merged" | "closed";
  headLabel: string;
  baseRef: string;
  headSha: string;
  authorId: number | null;
  authorLogin: string | null;
  mergedById: number | null;
  mergedByLogin: string | null;
  commits: number | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  mergeableState: string;
  approvals: number;
  changesRequested: number;
  pendingRequests: number;
  reviewersTruncated: boolean;
  checksRollup: "none" | "passing" | "pending" | "failing" | "unknown";
  checksTotal: number;
  checksFailing: number;
  checksTruncated: boolean;
  truncatedFields: string[];
  family: PrFamilies;
  sourceCreatedAt: Date;
  sourceUpdatedAt: Date;
  mergedAt: Date | null;
  closedAt: Date | null;
}

export interface PullRequestReviewerWrite {
  key: string;
  login: string;
  state: "approved" | "changes_requested" | "dismissed" | "requested";
  previousState: "approved" | "changes_requested" | "dismissed" | null;
  submittedAt: Date | null;
}

export interface PullRequestCheckWrite {
  key: string;
  name: string;
  appSlug: string | null;
  status: string;
  conclusion: string | null;
  detailsUrl: string | null;
  completedAt: Date | null;
}

export interface IssueLinkWrite {
  prId: string;
  closes: boolean;
  mentions: boolean;
}

/** A linked pull request as an issue's panel reads it (§ 3.10). */
export interface PullRequestReadRecord {
  id: string;
  repositoryId: number;
  nodeId: string;
  number: number;
  title: string;
  htmlUrl: string;
  state: "draft" | "open" | "merged" | "closed";
  headLabel: string;
  baseRef: string;
  headSha: string;
  authorId: number | null;
  authorLogin: string | null;
  mergedById: number | null;
  mergedByLogin: string | null;
  commits: number | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  mergeableState: string;
  approvals: number;
  changesRequested: number;
  pendingRequests: number;
  reviewersTruncated: boolean;
  checksRollup: "none" | "passing" | "pending" | "failing" | "unknown";
  checksTotal: number;
  checksFailing: number;
  checksTruncated: boolean;
  truncatedFields: string[];
  family: PrFamilies;
  sourceCreatedAt: Date;
  sourceUpdatedAt: Date;
  mergedAt: Date | null;
  closedAt: Date | null;
  closes: boolean;
  mentions: boolean;
  reviewers: PullRequestReviewerWrite[];
  checks: PullRequestCheckWrite[];
}

/** An issue's link facts, while the board links a repository's pull
 *  requests (PRLINK L2); null otherwise. Keys are read on every refresh, so
 *  coverage is complete, and nothing is outside scope or not loaded (those
 *  described imported copies' GitHub references). */
export interface IssueLinkFacts {
  linksTruncated: boolean;
  outsideScope: boolean;
  notLoaded: boolean;
  coverage: "complete" | "partial" | "denied" | "unknown";
  /** G3d: some linked pull requests' own binding lost access; they're left out. */
  someUnavailable: boolean;
}

/** Per-board pull request records (§ 3.8). Rows are locked board → issues
 *  → pull requests by ID. */
export interface BoardPullRequestRepository {
  /** The board's bindings that aren't unlinked or being removed. */
  liveBindings(organizationId: string, boardId: string): Promise<Array<{ bindingId: string; repositoryId: number }>>;
  isExcluded(organizationId: string, boardId: string, repositoryId: number, nodeId: string): Promise<boolean>;
  findPullRequest(organizationId: string, boardId: string, repositoryId: number, nodeId: string): Promise<StoredPullRequest | null>;
  /** Inserts or updates by (board, repository, node); returns the row ID. */
  upsertPullRequest(organizationId: string, boardId: string, write: PullRequestWrite): Promise<string>;
  replaceReviewers(organizationId: string, boardId: string, prId: string, rows: readonly PullRequestReviewerWrite[]): Promise<void>;
  /** Replaces the checks: rows of an older head SHA go with them. */
  replaceChecks(organizationId: string, boardId: string, prId: string, headSha: string, rows: readonly PullRequestCheckWrite[]): Promise<void>;
  /** Replaces the issue's links; returns the PR IDs it no longer links. */
  replaceIssueLinks(organizationId: string, boardId: string, issueId: string, links: readonly IssueLinkWrite[]): Promise<string[]>;
  /** Deletes those pull requests no issue links any more, under their row locks. */
  deleteOrphans(organizationId: string, boardId: string, prIds: readonly string[]): Promise<number>;
  /** G2e: removes a binding's pull requests (their links, reviewers and
   *  checks cascade) before its row is deleted. A board file has no cascade
   *  from the Postgres binding row. */
  deleteBindingPullRequests(organizationId: string, boardId: string, bindingId: string): Promise<void>;
  // P1b-2: reads and Hide pull request.
  issueLinkFacts(organizationId: string, boardId: string, issueId: string): Promise<IssueLinkFacts | null>;
  /** The issue's linked pull requests: open, draft, merged, closed, then most recently updated; at most 100. */
  listIssuePullRequests(organizationId: string, boardId: string, issueId: string): Promise<PullRequestReadRecord[]>;
  lockPullRequestById(organizationId: string, boardId: string, prId: string): Promise<{ repositoryId: number; nodeId: string } | null>;
  linkedIssueIds(organizationId: string, boardId: string, prId: string): Promise<string[]>;
  /** Records the hide; returns when it was (first) hidden. */
  exclude(organizationId: string, boardId: string, repositoryId: number, nodeId: string, userId: string): Promise<Date>;
  findExclusion(organizationId: string, boardId: string, repositoryId: number, nodeId: string): Promise<Date | null>;
  /** Which of these issues still exist on the board (a hide replay omits the rest). */
  existingIssueIds(organizationId: string, boardId: string, issueIds: readonly string[]): Promise<string[]>;
  /** P2b: the stored pull requests a delivery names, across the workspace's boards. */
  findForRefresh(organizationId: string, target: GitHubPrRefreshTarget, after: { boardId: string; prId: string } | null, limit: number): Promise<StoredPullRequestRef[]>;
  /** P2b-6: the binding's open or draft pull requests after `after` (by row ID), for a conditional checks re-read. */
  openForRecheck(organizationId: string, bindingId: string, after: string | null, limit: number): Promise<PullRequestRecheck[]>;
  /** P2b-6: GitHub answered 304 for both check families: they were verified now, if the head is unchanged. */
  touchChecksVerified(organizationId: string, boardId: string, prId: string, headSha: string, verifiedAt: string): Promise<void>;
  /** Deletes the row; its links, reviewers and checks cascade. */
  deletePullRequest(organizationId: string, boardId: string, prId: string): Promise<void>;
  // PRLINK L2 (docs/design/board-github-pr-links.md): a pull request named
  // by key belongs to one issue of the board.
  /** The board's issue with this number, archived ones included. */
  findIssueIdByNumber(organizationId: string, boardId: string, number: bigint): Promise<string | null>;
  /** Links the pull request to this one board issue (or to none) as closing it. */
  setPullRequestIssue(organizationId: string, boardId: string, prId: string, issueId: string | null): Promise<void>;
  /** PRLINK L3: what a status move by this link depends on. */
  pullRequestMoveFacts(organizationId: string, boardId: string, issueId: string, prId: string): Promise<PullRequestMoveFacts | null>;
  /** PRLINK L3: the furthest move this link made. */
  setAppliedMove(organizationId: string, boardId: string, issueId: string, prId: string, move: PullRequestMove): Promise<void>;
  /** FIX-17: the stored checks rollup and the last check activity announced
   *  for the pull request (`board_pr.checks_announced`), or null when it is gone. */
  checksAnnouncement(organizationId: string, boardId: string, prId: string): Promise<PullRequestChecksAnnouncement | null>;
  setChecksAnnounced(organizationId: string, boardId: string, prId: string, announced: ChecksAnnounced): Promise<void>;
}

/** The last check activity announced for a pull request (board-work-tracking § 4.5). */
export type ChecksAnnounced = "failing" | "passing";
export interface PullRequestChecksAnnouncement {
  rollup: PullRequestWrite["checksRollup"];
  announced: ChecksAnnounced | null;
}

/** A move a linked pull request makes (PRLINK L3). */
export type PullRequestMove = "in_progress" | "done";
export interface PullRequestMoveFacts {
  state: BoardStateCode;
  archived: boolean;
  /** When a person or token last changed the state (ISO), or null. */
  humanStateChangedAt: string | null;
  applied: PullRequestMove | "none";
}

/** The import's transaction: the board transaction plus the GitHub records
 *  Start and the import job check and write. */
export interface GitHubImportTransaction extends BoardTransaction {
  /** S1k-5: a bucket board's job checkpoints, in its file; absent in Postgres. */
  fileCheckpoints?: BoardFileJobCheckpoints;
  githubAccounts: GitHubAccountRepository;
  bindings: GitHubBindingRepository;
  /** P1b: linked pull requests. */
  pulls: BoardPullRequestRepository;
}
export type GitHubImportUnitOfWork = UnitOfWork<GitHubImportTransaction>;

/** The GitHub control plane's Postgres transaction (S1l-3b): accounts,
 *  bindings and jobs, with the catalog. */
export interface GitHubControlTransaction extends BoardCatalogTransaction {
  githubAccounts: GitHubAccountRepository;
  bindings: GitHubBindingRepository;
}
export type GitHubControlUnitOfWork = UnitOfWork<GitHubControlTransaction>;

// ---------------------------------------------------------------------------
// G3a: the signed delivery inbox (docs/design/board-github.md § G3 contract).

export const GITHUB_INSTALLATION_JOB_KIND = "board.github_installation";
export const GITHUB_INSTALLATION_JOB_VERSION = 1;

/** The events the inbox accepts; any other is acknowledged and dropped. */
export const GITHUB_DELIVERY_EVENTS = [
  "installation", "installation_repositories", "repository", "issues", "issue_comment", "label", "milestone",
  "pull_request", "pull_request_review", "check_run", "check_suite", "status",
] as const;
export type GitHubDeliveryEvent = (typeof GITHUB_DELIVERY_EVENTS)[number];
export type GitHubDeliverySubject = "issue" | "comment" | "label" | "milestone" | "installation" | "repositories" | "repository"
  | "pull_request" | "review" | "check" | "status";

/** A delivery's identity, as the closed validator keeps it: no titles,
 *  bodies, names or logins. */
export interface GitHubDeliveryFacts {
  deliveryId: string;
  event: GitHubDeliveryEvent;
  action: string | null;
  installationId: number;
  repositoryId: number | null;
  /** `installation_repositories`: the repositories it removed. */
  repositoryIds: number[];
  subjectKind: GitHubDeliverySubject;
  subjectId: number | null;
  subjectNumber: number | null;
  /** P2b: the commit a check or status event describes. */
  subjectSha: string | null;
  sourceUpdatedAt: Date | null;
}

export interface StoredGitHubDelivery extends Omit<GitHubDeliveryFacts, "installationId"> {
  id: string;
  organizationId: string;
  accountId: string;
  receivedAt: Date;
}

export interface GitHubDeliveryRepository {
  /** Every workspace account connected to this installation (ingress is
   *  unauthenticated: the installation names its tenants). */
  accountsForInstallation(installationId: number): Promise<Array<{ organizationId: string; accountId: string }>>;

  /** False when `(account, delivery)` was already stored. */
  insert(organizationId: string, accountId: string, facts: GitHubDeliveryFacts): Promise<boolean>;
  /** The account's unprocessed lifecycle deliveries, in receipt order. */
  pendingLifecycle(organizationId: string, accountId: string, limit: number): Promise<StoredGitHubDelivery[]>;
  markProcessed(organizationId: string, ids: readonly string[]): Promise<void>;
  /** G3b: the repository's deletions (issues deleted or transferred,
   *  comments deleted) received in the window, after `position`, in
   *  receipt order. Each binding consumes them through its own watermark. */
  repositoryDeletions(organizationId: string, repositoryId: number, window: { after: Date | null; before: Date },
    position: { receivedAt: Date; id: string } | null, limit: number): Promise<StoredGitHubDelivery[]>;
  /** Deletes the workspace's lifecycle deliveries processed before
   *  `before`, and repository deliveries received before it. */
  sweepProcessed(organizationId: string, before: Date): Promise<number>;
}

export interface GitHubDeliveryTransaction {
  deliveries: GitHubDeliveryRepository;
  jobs: BoardJobRepository;
}
export type GitHubDeliveryUnitOfWork = UnitOfWork<GitHubDeliveryTransaction>;

/** Lifecycle writes and their delivery's processed mark commit together,
 *  under the job's lease fence. */
export interface GitHubLifecycleTransaction extends GitHubDeliveryTransaction {
  accounts: GitHubAccountRepository;
  bindings: GitHubBindingRepository;
}
export type GitHubLifecycleUnitOfWork = UnitOfWork<GitHubLifecycleTransaction>;

/** Deletes a workspace's deliveries processed over seven days ago; one
 *  delayed run is queued per day that deliveries were processed. */
export const GITHUB_DELIVERY_SWEEP_JOB_KIND = "board.github_delivery_sweep";
export const GITHUB_DELIVERY_SWEEP_JOB_VERSION = 1;

/** P2b: a coalesced refresh of the stored pull requests a delivery names,
 *  keyed `pr:<repository>:<number>` or `sha:<repository>:<sha>`, re-armable. */
export const GITHUB_PR_REFRESH_JOB_KIND = "board.github_pr_refresh";
export const GITHUB_PR_REFRESH_JOB_VERSION = 1;
export type GitHubPrRefreshTarget = { repositoryId: number; number: number } | { repositoryId: number; sha: string };

/** A stored pull request a refresh revisits: one per board that holds it. */
export interface StoredPullRequestRef {
  boardId: string;
  prId: string;
  bindingId: string;
  repositoryId: number;
  nodeId: string;
  number: number;
  /** P2b-8: the row's validators, as stored when it was listed. */
  validators: PullRequestValidators;
}

/** G3c: one delayed run per binding and 15-minute slot: re-arms sync, or
 *  restarts a full snapshot when the last one is a day old. */
export const GITHUB_RECONCILE_JOB_KIND = "board.github_reconcile";
export const GITHUB_RECONCILE_JOB_VERSION = 1;
/** P2b-3: one continuous binding's pull request reconciliation. */
export const GITHUB_PR_RECONCILE_JOB_KIND = "board.github_pr_reconcile";
export const GITHUB_PR_RECONCILE_JOB_VERSION = 1;
/** FIX-89: whether GitHub answers again for a link paused for access. */
export const GITHUB_ACCESS_CHECK_JOB_KIND = "board.github_access_check";
export const GITHUB_ACCESS_CHECK_JOB_VERSION = 1;
