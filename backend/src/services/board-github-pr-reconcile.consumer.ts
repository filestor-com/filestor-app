// Pull request reconciliation (docs/design/board-work-tracking.md § 3.9,
// P2b-3) on the J1 runtime. G3c's 15-minute reconciliation re-arms one job
// per pull-request link (`pr-reconcile:<bindingId>`). A run lists the
// repository's pull requests, most recently updated first (the first page
// conditional on the last run's validator), until they fall 15 minutes
// below where the last run started. Each stored pull request whose
// `updated_at` changed re-arms its `pr:` refresh; a missed reopen is caught
// the same way, since the listing includes closed pull requests. Then the
// binding's open pull requests' checks are re-read on their stored
// validators (P2b-6): two 304s mark them verified, anything else re-arms
// the commit's `sha:` refresh. The run never stores content itself: the P2b-1 refresh does,
// with its own locks and rechecks.
//
// S1k-5d: reads and steps go through BoardJobPages, to the board's own
// storage. The cursor stays the job's in Postgres (`apply`); a bucket
// board's file is written only for verified checks, so a quiet run costs no
// upload.
import type { BillingWriteGate } from "./access-policy.service";
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardJobFence } from "./board-job-ports";
import { BoardJobLeaseLost, type BoardJobPages } from "./board-job-pages";
import {
  GITHUB_PR_RECONCILE_JOB_KIND, GITHUB_PR_RECONCILE_JOB_VERSION, GitHubProviderError,
  type GitHubAccountRecord, type GitHubAccountRepository, type GitHubAppPort, type GitHubBindingRecord, type GitHubBindingRepository,
  type GitHubImportTransaction,
} from "./board-github-ports";
import { prRefreshJob } from "./board-github-pr-refresh.consumer";
import { P2Budget, P2_COST } from "./board-github-p2-budget";
import { PullRequestRefresher } from "./board-pr-refresh";
import type { BoardReadRepository } from "./board-ports";

/** Listing overlap below the last run's start, as G3b's issue sync. */
export const PR_RECONCILE_OVERLAP_MS = 15 * 60 * 1000;
/** Pages of 100 one run lists at most; older changes wait for the daily sweep. */
const MAX_PAGES = 10;
/** Open pull requests whose checks one slice re-reads. */
const RECHECKS_PER_SLICE = 20;
const DEFAULT_RATE_WAIT_MS = 60_000;

interface Cursor {
  phase: "list" | "checks";
  page: string | null;
  pages: number;
  startedAt: string;
  /** The first page's validator, stored when the run finishes. */
  etag: string | null;
  /** P2b-6: the last open pull request (row ID) whose checks were re-read. */
  after: string | null;
}

function parsePayload(value: unknown): { bindingId: string } {
  const p = value as Record<string, unknown> | null;
  if (typeof p?.bindingId === "string" && p.bindingId.length > 0 && p.bindingId.length <= 128) return { bindingId: p.bindingId };
  throw new BoardJobPayloadError();
}

function parseCursor(value: unknown, now: Date): Cursor {
  if (value === null || value === undefined) return { phase: "list", page: null, pages: 0, startedAt: now.toISOString(), etag: null, after: null };
  const c = value as Record<string, unknown>;
  const text = (v: unknown, max: number) => v === null || (typeof v === "string" && v.length <= max);
  if ((c.phase === "list" || c.phase === "checks") && text(c.page, 1_024) && typeof c.pages === "number" && Number.isInteger(c.pages)
    && c.pages >= 0 && c.pages <= MAX_PAGES && typeof c.startedAt === "string" && !Number.isNaN(Date.parse(c.startedAt)) && text(c.etag, 512)
    && (c.after === undefined || text(c.after, 128))) {
    return { phase: c.phase, page: c.page as string | null, pages: c.pages, startedAt: c.startedAt, etag: c.etag as string | null, after: (c.after as string | null | undefined) ?? null };
  }
  throw new BoardJobPayloadError();
}

/** Re-arms a pull-request link's reconciliation (G3c's chain does). */
export function prReconcileJob(organizationId: string, bindingId: string) {
  return {
    organizationId, kind: GITHUB_PR_RECONCILE_JOB_KIND, payloadVersion: GITHUB_PR_RECONCILE_JOB_VERSION,
    payload: { bindingId }, dedupeKey: `pr-reconcile:${bindingId}`, rearm: true,
  };
}

export class BoardGitHubPrReconcileConsumer implements BoardJobConsumer {
  readonly kind = GITHUB_PR_RECONCILE_JOB_KIND;
  readonly payloadVersions = [GITHUB_PR_RECONCILE_JOB_VERSION] as const;
  private readonly now: () => Date;

  constructor(private readonly deps: {
    github: GitHubAppPort;
    /** S1k-5d: reads and steps in the board's own storage. */
    pages: BoardJobPages;
    bindings: Pick<GitHubBindingRepository, "findById" | "pause">;
    accounts: Pick<GitHubAccountRepository, "find" | "setRateLimitedUntil" | "spendP2Budget">;
    reads: Pick<BoardReadRepository, "findBoard">;
    billing: BillingWriteGate;
    now?: () => Date;
    /** P2b-5: requests per installation and hour (tests lower it). */
    p2RequestsPerHour?: number;
  }) {
    this.now = deps.now ?? (() => new Date());
    this.budget = new P2Budget(deps.accounts, deps.p2RequestsPerHour);
    this.refresher = new PullRequestRefresher(deps.github, this.now);
  }

  private readonly budget: P2Budget;
  private readonly refresher: PullRequestRefresher;

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const { job } = slice;
    const org = job.organizationId;
    const { bindingId } = parsePayload(job.payload);
    const cursor = parseCursor(job.cursor, this.now());
    // Re-armed every 15 minutes: a binding that can't sync now just ends.
    const binding = await this.deps.bindings.findById(org, bindingId);
    if (!binding || binding.status !== "complete") return { kind: "done" };
    const board = await this.deps.reads.findBoard(org, binding.boardId, { kind: "all" });
    if (!board || board.archivedAt !== null) return { kind: "done" };
    if ((await this.deps.billing(org)).blocked) return { kind: "done" };
    const account = binding.accountId ? await this.deps.accounts.find(org, binding.accountId) : null;
    if (!account || account.status !== "active") return { kind: "done" };
    if (account.rateLimitedUntil && account.rateLimitedUntil > this.now()) return { kind: "yield", cursor, notBefore: account.rateLimitedUntil };
    const fence: BoardJobFence = { jobId: job.id, owner: job.leaseOwner ?? "", epoch: job.leaseEpoch };
    try {
      if (cursor.phase === "list") {
        // P2b-5: each listing page waits for budget.
        const page = await this.budget.spend(org, account.id, P2_COST.page);
        if (!page.allowed) return { kind: "yield", cursor, notBefore: page.resetsAt };
        return await this.listPage(binding, account.installationId, cursor, fence, slice.signal);
      }
      return await this.checks(binding, account, cursor, fence, slice);
    } catch (error) {
      if (error instanceof BoardJobLeaseLost) return { kind: "retry", code: "BOARD_JOB_LEASE_LOST" };
      return this.failure(binding, account.id, cursor, error);
    }
  }

  /** One page of the listing: changed stored pull requests re-arm their refresh. */
  private async listPage(binding: GitHubBindingRecord, installationId: number, cursor: Cursor, fence: BoardJobFence, signal: AbortSignal): Promise<BoardJobOutcome> {
    const org = binding.organizationId;
    const first = cursor.page === null;
    const answer = await this.deps.github.listPullRequestsUpdated(installationId, binding.repositoryId, cursor.page, first ? binding.prListEtag : null, signal);
    let next: Cursor = { ...cursor, phase: "checks", page: null };
    let changed: number[] = [];
    if (!answer.notModified) {
      const etag = first ? answer.etag : cursor.etag;
      // Nothing older than the last run's start (less the overlap) is new. A
      // pull-request link's first window starts exactly when it was linked:
      // nothing from before the link, and nothing after it missed (PRLINK-9).
      const floor = binding.prReconciledThrough !== null
        ? new Date(binding.prReconciledThrough.getTime() - PR_RECONCILE_OVERLAP_MS)
        : binding.startedAt;
      const recent = answer.value.items.filter((pr) => pr.updatedAt >= floor);
      // A pull-request link re-checks every recently updated pull request,
      // since a new title or branch can name an issue (PRLINK L2). It follows
      // new work only: pull requests from before the link aren't looked for
      // (PRLINK-9), as the window starts when it is linked.
      changed = recent.map((pr) => pr.number);
      const more = recent.length === answer.value.items.length && answer.value.next !== null && cursor.pages + 1 < MAX_PAGES;
      next = more ? { ...cursor, page: answer.value.next, pages: cursor.pages + 1, etag } : { ...cursor, phase: "checks", page: null, etag };
    }
    // No board data: the re-armed refreshes and the cursor commit together in Postgres.
    await this.deps.pages.apply(org, binding.boardId, fence, next, null, async (tx) => {
      for (const number of changed) await tx.jobs.enqueue(prRefreshJob(org, { repositoryId: binding.repositoryId, number }));
    });
    return { kind: "yield", cursor: next };
  }

  /**
   * P2b-6: up to 20 open pull requests' checks, re-read on their stored
   * validators. Both 304 (which GitHub doesn't count against the primary
   * limit, so neither does the budget): verified now. Otherwise, or without
   * validators, the commit's refresh is re-armed. A slice ends at its
   * deadline or a rate limit, keeping what it read and charging the requests
   * it made; the next resumes after the last pull request it finished. The
   * last slice records the run.
   */
  private async checks(binding: GitHubBindingRecord, account: GitHubAccountRecord, cursor: Cursor, fence: BoardJobFence, slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const org = binding.organizationId;
    const open = await this.deps.pages.read(org, binding.boardId, ({ pulls }) => pulls.openForRecheck(org, binding.id, cursor.after, RECHECKS_PER_SLICE));
    if (open.length > 0) {
      const room = await this.budget.spend(org, account.id, 0);
      if (!room.allowed) return { kind: "yield", cursor, notBefore: room.resetsAt };
    }
    const verified: typeof open = [];
    const refresh = new Map<string, { repositoryId: number; sha: string }>();
    let spent = 0;
    let finished = 0;
    let limited: GitHubProviderError | null = null;
    for (const pr of open) {
      // One slice's work: past its deadline, the rest resumes after the last one finished.
      if (finished > 0 && this.now().getTime() >= slice.deadline) break;
      let unchanged = false;
      try {
        const answer = await this.refresher.recheck(account.installationId, pr, slice.signal);
        unchanged = answer.unchanged;
        spent += answer.requests;
      } catch (error) {
        // A rate limit ends the slice; any other answer is the refresh's to handle.
        if (error instanceof GitHubProviderError && error.kind === "rate_limited") {
          limited = error;
          break;
        }
      }
      if (unchanged) verified.push(pr);
      else refresh.set(`${pr.repositoryId}:${pr.headSha}`, { repositoryId: pr.repositoryId, sha: pr.headSha });
      finished += 1;
    }
    // Requests already made count, whatever ended the slice.
    if (spent > 0) await this.budget.charge(org, account.id, spent);
    const last = open[finished - 1];
    const more = limited !== null || finished < open.length || open.length === RECHECKS_PER_SLICE;
    const next: Cursor | null = !more ? null : last ? { ...cursor, after: last.id } : cursor;
    const now = this.now().toISOString();
    // Verified checks are board data; a bucket board's file is written only for them.
    const touch = verified.length === 0 ? null : async (tx: GitHubImportTransaction) => {
      for (const pr of verified) await tx.pulls.touchChecksVerified(org, pr.boardId, pr.id, pr.headSha, now);
    };
    await this.deps.pages.apply(org, binding.boardId, fence, next, touch, async (tx) => {
      for (const target of refresh.values()) await tx.jobs.enqueue(prRefreshJob(org, target));
      if (!more) {
        // A 304 keeps the stored validator; a replaced generation records nothing.
        await tx.bindings.setSyncState(org, binding.id, binding.generation, {
          prReconciledThrough: new Date(cursor.startedAt), ...(cursor.etag !== null ? { prListEtag: cursor.etag } : {}),
        });
      }
    });
    // The account waits out the limit; the run resumes where it stopped.
    if (limited && next) return this.failure(binding, account.id, next, limited);
    return next ? { kind: "yield", cursor: next } : { kind: "done" };
  }

  private async failure(binding: GitHubBindingRecord, accountId: string, cursor: Cursor, error: unknown): Promise<BoardJobOutcome> {
    if (!(error instanceof GitHubProviderError)) {
      console.error("GitHub pull request reconciliation failed", error instanceof Error ? error.name : "unknown error");
      return { kind: "retry", code: "BOARD_JOB_CONSUMER_ERROR" };
    }
    switch (error.kind) {
      case "forbidden":
      case "unauthorized":
        await this.deps.bindings.pause(binding.organizationId, binding.id, binding.generation, "access", "BOARD_GITHUB_ACCESS_LOST");
        return { kind: "done" };
      case "not_found":
        // The repository is gone: G3's sync records that; nothing to list.
        return { kind: "done" };
      case "rate_limited": {
        const until = error.retryAt && error.retryAt > this.now() ? error.retryAt : new Date(this.now().getTime() + DEFAULT_RATE_WAIT_MS);
        await this.deps.accounts.setRateLimitedUntil(binding.organizationId, accountId, until);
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
