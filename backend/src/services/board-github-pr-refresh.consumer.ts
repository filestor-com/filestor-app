// Pull request refreshes from webhooks (docs/design/board-work-tracking.md
// § 3.9, P2b) on the J1 runtime. A delivery re-arms one job per pull request
// (`pr:<repository>:<number>`) or commit (`sha:<repository>:<sha>`), so a
// burst is one refresh. A run finds the stored rows it names on every board
// of the workspace (a SHA nothing stores is ignored), re-reads each with its
// owning binding's installation outside any transaction, and stores it
// under that board's lock with the binding rechecked, exclusions honored,
// older reads discarded and denied families kept (§ 3.6).
//
// Imports removed (docs/design/board-github-imports-removed.md): rows are
// refreshed for pull-request links only, and P2b-2's closing-issue reads for
// imported copies are gone; a pull request run then follows connected
// accounts (PRLINK-10) and re-matches each link by key (PRLINK L2).
//
// S1k-5e: rows are found on every board, bucket boards
// included, through the cross-board lookups (S1j-3). Each row is stored in
// its own board's storage (BoardJobPages.apply); the run's cursor stays in
// Postgres.
import { GITHUB_BINDING_LIMIT } from "@filestor/shared/board-github";
import type { BillingWriteGate } from "./access-policy.service";
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardJobFence } from "./board-job-ports";
import { BoardJobLeaseLost, type BoardJobPages } from "./board-job-pages";
import {
  GITHUB_PR_REFRESH_JOB_KIND, GITHUB_PR_REFRESH_JOB_VERSION, GitHubProviderError,
  type BoardPullRequestRepository, type GitHubAccountRepository, type GitHubAppPort, type GitHubBindingRepository, type GitHubControlUnitOfWork,
  type GitHubAccountRecord, type GitHubBindingRecord, type GitHubPrRefreshTarget, type StoredPullRequestRef,
} from "./board-github-ports";
import type { BoardReadRepository } from "./board-ports";
import { PullRequestRefresher, type RefreshedPullRequest } from "./board-pr-refresh";
import { pullRequestIssueNumber, pullRequestKeys } from "./board-pr-key";
import { queueReconcile } from "./board-github-reconcile";
import { pullRequestMove, requestedMove } from "./board-pr-status";
import { firstStateOf } from "./board-states";
import { PullRequestActivity } from "./board-pr-activity";
import { GITHUB_SYNC } from "./board-ports";
import { P2Budget, P2_COST } from "./board-github-p2-budget";

/** Re-arms one pull request's or commit's coalesced refresh (ingress and reconciliation). */
export function prRefreshJob(organizationId: string, target: GitHubPrRefreshTarget) {
  return {
    organizationId, kind: GITHUB_PR_REFRESH_JOB_KIND, payloadVersion: GITHUB_PR_REFRESH_JOB_VERSION,
    payload: { ...target }, dedupeKey: "number" in target ? `pr:${target.repositoryId}:${target.number}` : `sha:${target.repositoryId}:${target.sha}`,
    rearm: true,
  };
}

/** Stored rows one delivery revisits (one per board holding the pull request). */
const MAX_ROWS = 20;
const DEFAULT_RATE_WAIT_MS = 60_000;

function parsePayload(value: unknown): GitHubPrRefreshTarget {
  const p = value as Record<string, unknown> | null;
  const repositoryId = p?.repositoryId;
  if (typeof repositoryId !== "number" || !Number.isSafeInteger(repositoryId) || repositoryId <= 0) throw new BoardJobPayloadError();
  if (typeof p!.number === "number" && Number.isInteger(p!.number) && p!.number > 0) return { repositoryId, number: p!.number };
  if (typeof p!.sha === "string" && /^[0-9a-f]{40}$/.test(p!.sha)) return { repositoryId, sha: p!.sha };
  throw new BoardJobPayloadError();
}

/** The last stored row finished, so a run past its slice resumes after it;
 *  or, once the rows are done, the last pull-request link
 *  finished (PRLINK L2), so the links resume after it. */
type RowCursor = { boardId: string; prId: string } | null;
type Cursor = RowCursor | { linkAfter: string };

function parseCursor(value: unknown): Cursor {
  if (value === null || value === undefined) return null;
  const c = value as Record<string, unknown>;
  const id = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 128;
  if (id(c.boardId) && id(c.prId)) return { boardId: c.boardId as string, prId: c.prId as string };
  if (id(c.linkAfter)) return { linkAfter: c.linkAfter as string };
  throw new BoardJobPayloadError();
}

/** Pull-request links read per page. */
const LINKS_PAGE = 20;
/** Connected accounts read per page during discovery. */
const ACCOUNTS_PAGE = 50;

class LeaseLost extends Error {
  constructor() {
    super("Job lease lost");
    this.name = "LeaseLost";
  }
}

/** The binding generation and account a GitHub read used, so its failure
 *  is recorded against them, not a replacement. */
interface ReadContext {
  bindingId: string;
  generation: bigint;
  accountId: string;
}

class ReadFailed extends Error {
  constructor(readonly context: ReadContext, readonly error: unknown) {
    super("GitHub read failed");
    this.name = "ReadFailed";
  }
}

/** Billing blocked: the run ends at once; reconciliation recovers what was missed. */
const BILLING_BLOCKED: BoardJobOutcome = { kind: "done" };

export class BoardGitHubPrRefreshConsumer implements BoardJobConsumer {
  readonly kind = GITHUB_PR_REFRESH_JOB_KIND;
  readonly payloadVersions = [GITHUB_PR_REFRESH_JOB_VERSION] as const;
  private readonly now: () => Date;
  private readonly refresher: PullRequestRefresher;
  private readonly activity: PullRequestActivity;
  private readonly budget: P2Budget;

  constructor(private readonly deps: {
    github: GitHubAppPort;
    /** The control plane: pull-request links PRLINK-10 creates. */
    uow: GitHubControlUnitOfWork;
    /** S1k-5e: board writes, in each board's own storage. */
    pages: BoardJobPages;
    /** Workspace-wide lookups, across both storage modes. */
    pulls: Pick<BoardPullRequestRepository, "findForRefresh">;
    bindings: Pick<GitHubBindingRepository, "findById" | "pause" | "listPullRequestLinksForRepository" | "findActiveBoardByKey">;
    accounts: Pick<GitHubAccountRepository, "find" | "list" | "setRateLimitedUntil" | "spendP2Budget">;
    reads: Pick<BoardReadRepository, "findBoard">;
    billing: BillingWriteGate;
    now?: () => Date;
    /** P2b-5: requests per installation and hour (tests lower it). */
    p2RequestsPerHour?: number;
  }) {
    this.now = deps.now ?? (() => new Date());
    this.activity = new PullRequestActivity();
    this.refresher = new PullRequestRefresher(deps.github, this.now, this.activity);
    this.budget = new P2Budget(deps.accounts, deps.p2RequestsPerHour);
  }

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const { job } = slice;
    const org = job.organizationId;
    const target = parsePayload(job.payload);
    const resumed = parseCursor(job.cursor);
    // Resuming the links: the rows are done.
    if (resumed !== null && "linkAfter" in resumed) {
      return "number" in target ? (await this.pullRequestLinks(org, target, resumed.linkAfter, slice)) ?? { kind: "done" } : { kind: "done" };
    }
    let cursor: RowCursor = resumed;
    const fence: BoardJobFence = { jobId: job.id, owner: job.leaseOwner ?? "", epoch: job.leaseEpoch };
    const rows = await this.deps.pulls.findForRefresh(org, target, cursor, MAX_ROWS);
    let refreshed = 0;
    for (const row of rows) {
      // One slice's work: past its deadline, the rest resumes after the last row.
      if (refreshed > 0 && this.now().getTime() >= slice.deadline) return { kind: "yield", cursor };
      // Checked before every row, so a subscription change mid-run stops it.
      if ((await this.deps.billing(org)).blocked) return BILLING_BLOCKED;
      try {
        const outcome = await this.refreshRow(org, row, target, cursor, fence, slice.signal);
        if (outcome) return outcome;
      } catch (error) {
        if (error instanceof LeaseLost || error instanceof BoardJobLeaseLost) return { kind: "retry", code: "BOARD_JOB_LEASE_LOST" };
        const outcome = await this.failure(org, error, cursor);
        if (outcome) return outcome;
      }
      cursor = { boardId: row.boardId, prId: row.prId };
      refreshed += 1;
    }
    // A full page may have more rows after it (skipped rows count too).
    if (rows.length === MAX_ROWS) return { kind: "yield", cursor };
    if ("number" in target) {
      const followed = await this.followConnected(org, target, cursor, slice.signal);
      if (followed) return followed;
      const linked = await this.pullRequestLinks(org, target, null, slice);
      if (linked) return linked;
    }
    return { kind: "done" };
  }

  /**
   * PRLINK-10 (docs/design/board-github-pr-links.md), as in Linear:
   * connecting GitHub is the one step. A pull request in any repository a
   * connected account can read, whose branch or title names a board's key,
   * gives that board a pull-request link of the repository if it has no
   * binding of it yet; `pullRequestLinks` then attaches it. The first key
   * that is a board of the workspace wins. A repository the board already
   * binds keeps its binding.
   */
  private async followConnected(org: string, target: { repositoryId: number; number: number }, cursor: Cursor, signal: AbortSignal): Promise<BoardJobOutcome | null> {
    // Billing first: nothing is read from GitHub for a blocked workspace
    // (Codex review on #724; docs/security.md).
    if ((await this.deps.billing(org)).blocked) return BILLING_BLOCKED;
    // Every connected account, a page at a time (up to the workspace's limit).
    let limitedUntil: Date | null = null;
    let after: { login: string; id: string } | null = null;
    for (;;) {
      const accounts = await this.deps.accounts.list(org, after, ACCOUNTS_PAGE);
      for (const account of accounts) {
        if (account.status !== "active") continue;
        // Waiting out a rate limit: remembered, so the run waits for it
        // rather than ending with the pull request undiscovered.
        if (account.rateLimitedUntil && account.rateLimitedUntil > this.now()) {
          if (!limitedUntil || account.rateLimitedUntil < limitedUntil) limitedUntil = account.rateLimitedUntil;
          continue;
        }
        const outcome = await this.discoverWith(org, target, account, cursor, signal);
        // Out of budget: like a rate limit, remembered while others are tried.
        if (outcome !== null && typeof outcome === "object" && "budgetResetsAt" in outcome) {
          if (!limitedUntil || outcome.budgetResetsAt < limitedUntil) limitedUntil = outcome.budgetResetsAt;
          continue;
        }
        if (outcome !== "unreadable") return outcome;
      }
      if (accounts.length < ACCOUNTS_PAGE) break;
      const last = accounts[accounts.length - 1]!;
      after = { login: last.login, id: last.id };
    }
    // No account could read it now; one waiting out a rate limit or its budget may later.
    return limitedUntil ? { kind: "yield", cursor, notBefore: limitedUntil } : null;
  }

  /** One account's discovery: an outcome, null when done, or "unreadable"
   *  when this account's installation can't read the repository. */
  private async discoverWith(org: string, target: { repositoryId: number; number: number }, account: GitHubAccountRecord, cursor: Cursor, signal: AbortSignal): Promise<BoardJobOutcome | null | "unreadable" | { budgetResetsAt: Date }> {
    const spent = await this.budget.spend(org, account.id, P2_COST.page * 2);
    if (!spent.allowed) return { budgetResetsAt: spent.resetsAt };
    try {
      const answer = await this.deps.github.getPullRequest(account.installationId, target.repositoryId, target.number, null, signal);
      if (answer.notModified) return null;
      const pr = answer.value;
      let boardId: string | null = null;
      for (const key of pullRequestKeys(pr.headLabel, pr.title)) {
        boardId = (await this.deps.bindings.findActiveBoardByKey(org, key))?.id ?? null;
        if (boardId) break;
      }
      if (!boardId) return null;
      const repository = await this.deps.github.getRepository(account.installationId, target.repositoryId, signal);
      // Billing again before anything is stored.
      if ((await this.deps.billing(org)).blocked) return BILLING_BLOCKED;
      const board = boardId;
      await this.deps.uow.run(async (tx) => {
        if (!await tx.boards.lockBoard(org, board)) return;
        // Already bound, or full.
        if (await tx.bindings.findLive(org, board, repository.id)) return;
        if (await tx.bindings.countLive(org, board) >= GITHUB_BINDING_LIMIT) return;
        const binding = await tx.bindings.create(org, board, crypto.randomUUID(), {
          accountId: account.id, repositoryId: repository.id, repositoryNodeId: repository.nodeId, repositoryFullName: repository.fullName,
          repositoryPrivate: repository.private, startedByUserId: null,
        });
        await tx.bindings.finish(org, binding.id, binding.generation);
        await queueReconcile(tx.jobs, org, binding.id, this.now());
      });
      return null;
    } catch (error) {
      // This account's installation can't read the repository: try the next.
      if (error instanceof GitHubProviderError && (error.kind === "not_found" || error.kind === "forbidden")) return "unreadable";
      if (error instanceof GitHubProviderError && error.kind === "rate_limited") {
        const until = error.retryAt && error.retryAt > this.now() ? error.retryAt : new Date(this.now().getTime() + DEFAULT_RATE_WAIT_MS);
        await this.deps.accounts.setRateLimitedUntil(org, account.id, until);
        return { kind: "yield", cursor, notBefore: until };
      }
      throw error;
    }
  }

  /**
   * PRLINK L2 (docs/design/board-github-pr-links.md): on each board that
   * links this repository's pull requests, the pull request belongs to the
   * board's own issue whose key is first in its branch, then its title. It is
   * stored and linked there, re-matched on every refresh, and unlinked (and
   * removed once nothing links it) when no key names an issue. Hidden pull
   * requests stay hidden. The text is read for the key and never stored
   * beyond the title the row already keeps.
   */
  private async pullRequestLinks(org: string, target: { repositoryId: number; number: number }, after: string | null, slice: BoardJobSlice): Promise<BoardJobOutcome | null> {
    // Every link of the repository, a page at a time; a run past its slice,
    // a rate limit or the budget resumes after the last link finished.
    let last = after;
    let done = 0;
    for (;;) {
      const page = await this.deps.bindings.listPullRequestLinksForRepository(org, target.repositoryId, last, LINKS_PAGE);
      for (const binding of page) {
        const cursor: Cursor = last === null ? null : { linkAfter: last };
        if (done > 0 && this.now().getTime() >= slice.deadline) return { kind: "yield", cursor };
        const outcome = await this.pullRequestLink(org, target, binding, cursor, slice.signal);
        if (outcome) return outcome;
        last = binding.id;
        done += 1;
      }
      if (page.length < LINKS_PAGE) return null;
    }
  }

  /** One link's pull request: an outcome only when the whole run must stop. */
  private async pullRequestLink(org: string, target: { repositoryId: number; number: number }, binding: GitHubBindingRecord, cursor: Cursor, signal: AbortSignal): Promise<BoardJobOutcome | null> {
    if ((await this.deps.billing(org)).blocked) return BILLING_BLOCKED;
    const board = await this.deps.reads.findBoard(org, binding.boardId, { kind: "all" });
    if (!board || board.archivedAt !== null) return null;
    const account = binding.accountId ? await this.deps.accounts.find(org, binding.accountId) : null;
    if (!account || account.status !== "active") return null;
    if (account.rateLimitedUntil && account.rateLimitedUntil > this.now()) return { kind: "yield", cursor, notBefore: account.rateLimitedUntil };
    const plan = await this.budget.refresh(org, account.id);
    if ("resetsAt" in plan) return { kind: "yield", cursor, notBefore: plan.resetsAt };
    let refreshed: RefreshedPullRequest | null;
    try {
      refreshed = await this.refresher.read(binding.id, account.installationId, target, signal, { checks: plan.checks });
    } catch (error) {
      return this.failure(org, new ReadFailed({ bindingId: binding.id, generation: binding.generation, accountId: account.id }, error), cursor);
    }
    // Gone on GitHub, or billing blocked while it was read: nothing to store.
    if (!refreshed || (await this.deps.billing(org)).blocked) return null;
    const number = pullRequestIssueNumber(board.key, refreshed.write.headLabel, refreshed.write.title);
    await this.deps.pages.write(org, binding.boardId, async (tx) => {
      const locked = await tx.boards.lockBoard(org, binding.boardId);
      const live = await tx.bindings.lockById(org, binding.id);
      // Archived, unlinked, replaced or paused meanwhile: store nothing.
      if (!locked || locked.archivedAt !== null || !live || live.generation !== binding.generation || live.status !== "complete") return;
      const { repositoryId, nodeId } = refreshed.write;
      if (await tx.pulls.isExcluded(org, binding.boardId, repositoryId, nodeId)) return;
      const stored = await tx.pulls.findPullRequest(org, binding.boardId, repositoryId, nodeId);
      // A newer read already stored this pull request (overlapping runs):
      // this older read changes nothing, its association included.
      if (stored?.family.pr && stored.family.pr.readStartedAt > (refreshed.write.family.pr?.readStartedAt ?? "")) return;
      const issueId = number === null ? null : await tx.pulls.findIssueIdByNumber(org, binding.boardId, number);
      // FIX-17: the links before and after, for pr_linked / pr_unlinked.
      const linksOf = async (prId: string) => (await tx.pulls.linkedIssueIds(org, binding.boardId, prId)).map((linked) => ({ issueId: linked, prId }));
      if (issueId === null) {
        // No key names an issue (any more): unlink it, and drop the row once nothing links it.
        if (stored) {
          const before = await linksOf(stored.id);
          await tx.pulls.setPullRequestIssue(org, binding.boardId, stored.id, null);
          await this.activity.recordLinkChanges(tx, org, binding.boardId, before, await linksOf(stored.id));
          await tx.pulls.deleteOrphans(org, binding.boardId, [stored.id]);
        }
        return;
      }
      const prId = await this.refresher.store(tx, org, binding.boardId, { ...refreshed, write: { ...refreshed.write, bindingId: binding.id } });
      const before = await linksOf(prId);
      await tx.pulls.setPullRequestIssue(org, binding.boardId, prId, issueId);
      await this.activity.recordLinkChanges(tx, org, binding.boardId, before, await linksOf(prId));
      // PRLINK L3: status follows (opened → In progress, merged → Done),
      // forward only, once per link, and never over a later move of yours.
      // A superseded read returned above, so it never moves anything.
      const request = requestedMove({ state: refreshed.write.state, createdAt: refreshed.write.sourceCreatedAt, mergedAt: refreshed.write.mergedAt });
      const facts = request ? await tx.pulls.pullRequestMoveFacts(org, binding.boardId, issueId, prId) : null;
      if (request && facts) {
        const decision = pullRequestMove(facts, request);
        if (decision.state) {
          // The first state of the category, in board order
          // (docs/design/board-custom-states.md); the decision compared categories.
          const target = firstStateOf(await tx.states.listStates(org, binding.boardId), decision.state);
          await tx.issues.setStateFromPullRequest(org, binding.boardId, issueId, target.category, target.id);
          await tx.issues.insertActivity(org, binding.boardId, issueId, null, "moved", ["state"], GITHUB_SYNC);
        }
        if (decision.record) await tx.pulls.setAppliedMove(org, binding.boardId, issueId, prId, request.move);
      }
    });
    return null;
  }

  /** One board's row; an outcome only when the whole run must stop. */
  private async refreshRow(org: string, row: StoredPullRequestRef, target: GitHubPrRefreshTarget, cursor: Cursor, fence: BoardJobFence, signal: AbortSignal): Promise<BoardJobOutcome | null> {
    const binding = await this.deps.bindings.findById(org, row.bindingId);
    // A pull-request link's rows are re-matched by `pullRequestLinks` for a
    // pull request, and refreshed here for a commit's checks (PRLINK L2).
    // Imports, and their rows, are gone (board-github-imports-removed.md).
    if (!binding || "number" in target || binding.status !== "complete") return null;
    const board = await this.deps.reads.findBoard(org, binding.boardId, { kind: "all" });
    if (!board || board.archivedAt !== null) return null;
    const account = binding.accountId ? await this.deps.accounts.find(org, binding.accountId) : null;
    if (!account || account.status !== "active") return null;
    if (account.rateLimitedUntil && account.rateLimitedUntil > this.now()) return { kind: "yield", cursor, notBefore: account.rateLimitedUntil };
    const context: ReadContext = { bindingId: binding.id, generation: binding.generation, accountId: account.id };
    // P2b-5: over budget, checks wait before state; with none left, the run waits.
    const plan = await this.budget.refresh(org, account.id);
    if ("resetsAt" in plan) return { kind: "yield", cursor, notBefore: plan.resetsAt };
    let refreshed;
    try {
      // P2b-8: re-read conditionally on the row's stored validators.
      refreshed = await this.refresher.read(binding.id, account.installationId, { repositoryId: row.repositoryId, number: row.number }, signal,
        { checks: plan.checks, stored: row.validators });
    } catch (error) {
      throw new ReadFailed(context, error);
    }
    // Billing blocked while GitHub was read: store nothing.
    if ((await this.deps.billing(org)).blocked) return BILLING_BLOCKED;
    // The row is stored in its board's storage; the cursor moves in Postgres.
    await this.deps.pages.apply(org, row.boardId, fence, { boardId: row.boardId, prId: row.prId }, async (tx) => {
      const locked = await tx.boards.lockBoard(org, row.boardId);
      const live = await tx.bindings.lockById(org, binding.id);
      // Archived, replaced or no longer syncing meanwhile: store nothing.
      if (!locked || locked.archivedAt !== null || !live || live.generation !== binding.generation || live.status !== "complete") return;
      // Hidden meanwhile (Hide pull request), or deleted with its last link
      // (§ 3.8's orphan removal): never brought back.
      const stillStored = await tx.pulls.findPullRequest(org, row.boardId, row.repositoryId, row.nodeId);
      if (refreshed && stillStored && !await tx.pulls.isExcluded(org, row.boardId, row.repositoryId, row.nodeId)) {
        await this.refresher.store(tx, org, row.boardId, refreshed);
      }
    }, async () => {});
    return null;
  }

  /** GitHub's answer for one row: stop the run, or go on with the next row. */
  private async failure(org: string, failed: unknown, cursor: Cursor): Promise<BoardJobOutcome | null> {
    const context = failed instanceof ReadFailed ? failed.context : null;
    const error = failed instanceof ReadFailed ? failed.error : failed;
    if (!(error instanceof GitHubProviderError) || !context) {
      console.error("GitHub pull request refresh failed", error instanceof Error ? error.name : "unknown error");
      return { kind: "retry", code: "BOARD_JOB_CONSUMER_ERROR" };
    }
    switch (error.kind) {
      case "forbidden":
      case "unauthorized":
        // Fenced by the generation read: a restarted binding isn't paused.
        await this.deps.bindings.pause(org, context.bindingId, context.generation, "access", "BOARD_GITHUB_ACCESS_LOST");
        return null;
      case "rate_limited": {
        const until = error.retryAt && error.retryAt > this.now() ? error.retryAt : new Date(this.now().getTime() + DEFAULT_RATE_WAIT_MS);
        // The account whose installation was limited, not a replacement.
        await this.deps.accounts.setRateLimitedUntil(org, context.accountId, until);
        return { kind: "yield", cursor, notBefore: until };
      }
      case "invalid_response":
      case "authorization_failed":
        return { kind: "fail", code: "BOARD_GITHUB_INVALID_RESPONSE" };
      default:
        return { kind: "retry", code: "BOARD_GITHUB_UNAVAILABLE" };
    }
  }
}
