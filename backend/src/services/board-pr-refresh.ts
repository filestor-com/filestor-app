// Refreshing one linked pull request (docs/design/board-work-tracking.md
// § 3.2–3.6, § 3.8b): read its families outside any transaction, then store
// them under the caller's board lock, never letting an older read replace a
// newer one and keeping a denied family's last known values (§ 3.6). Shared
// by the links consumer (P1b) and the pull request refresh consumer (P2b).
import {
  GitHubProviderError, type GitHubAppPort, type GitHubCheckRun, type GitHubCommitStatus, type GitHubImportTransaction, type GitHubListPage,
  type GitHubNotModified, type GitHubReview, type GitHubValidated, type PrFamilies, type PrFamilyRecord, type PrPageValidator, type PullRequestCheckWrite,
  type PullRequestReviewerWrite, type PullRequestValidators, type PullRequestWrite, type StoredPullRequest,
} from "./board-github-ports";
import { PullRequestActivity } from "./board-pr-activity";
import { checksSummary, cut, mergeableState, prState, reviewRollup, type FamilyCoverage } from "./board-pr-rollup";

const PAGE_BOUND = { reviews: 10, checks: 10, statuses: 5 } as const;

/** One fetched pull request, ready to store. */
export interface RefreshedPullRequest {
  write: PullRequestWrite;
  reviewers: PullRequestReviewerWrite[];
  checks: PullRequestCheckWrite[];
  /** P2b-5: checks weren't read (over budget); their families are partial. */
  checksDeferred?: boolean;
  /**
   * P2b-8: families GitHub answered 304 for on every stored page. They
   * weren't read, so `write` carries them as partial; storing keeps the
   * stored rows and counts with these records instead, when it still can.
   */
  unchanged?: { reviews?: PrFamilyRecord; checks?: PrFamilyRecord; statuses?: PrFamilyRecord };
}

/** One page of a family, read conditionally when `etag` is given. */
type PageRead<T> = (page: string | null, etag: string | null) => Promise<GitHubValidated<GitHubListPage<T> & { totalCount?: number }> | GitHubNotModified>;

const NOT_READ = { items: [], total: 0, coverage: "partial" as FamilyCoverage, pages: null, lastPageItems: 0 };
/** Validators and page tokens longer than this aren't kept. */
const MAX_ETAG = 512;
const MAX_PAGE_TOKEN = 512;
/** Every family is read with `per_page=100` (§ 3.3). */
const PER_PAGE = 100;

export class PullRequestRefresher {
  constructor(private readonly github: GitHubAppPort, private readonly now: () => Date,
    private readonly activity: PullRequestActivity = new PullRequestActivity()) {}

  /** One pull request's families, read outside any transaction. Null when
   *  GitHub no longer has it. */
  async read(bindingId: string, installationId: number, ref: { repositoryId: number; number: number }, signal: AbortSignal,
    options: { checks?: boolean; stored?: PullRequestValidators | null } = {}): Promise<RefreshedPullRequest | null> {
    const deferChecks = options.checks === false;
    const inst = installationId;
    const startedAt = this.now().toISOString();
    let pr;
    try {
      const answer = await this.github.getPullRequest(inst, ref.repositoryId, ref.number, null, signal);
      if (answer.notModified) return null;
      pr = answer.value;
    } catch (error) {
      if (error instanceof GitHubProviderError && error.kind === "not_found") return null;
      throw error;
    }
    const stored = options.stored ?? null;
    const readReviews: PageRead<GitHubReview> = (page, etag) => this.github.listPullRequestReviews(inst, ref.repositoryId, pr.number, page, etag, signal);
    const readRuns: PageRead<GitHubCheckRun> = (page, etag) => this.github.listCheckRuns(inst, ref.repositoryId, pr.headSha, page, etag, signal);
    const readStatuses: PageRead<GitHubCommitStatus> = (page, etag) => this.github.listCommitStatuses(inst, ref.repositoryId, pr.headSha, page, etag, signal);
    // P2b-8 (§ 3.3): a family re-verified page by page isn't read again.
    // Reviews only while the pull request is unchanged too, since its
    // requested reviewers count with them.
    const reviewsSame = stored !== null && stored.sourceUpdatedAt.getTime() === pr.updatedAt.getTime()
      && (await this.unchanged(stored.family.reviews, readReviews)).unchanged;
    // Checks and statuses only together: their rollup needs both. The
    // validators' URLs name the head, so a new head has none.
    const checksSame = !deferChecks && stored !== null && stored.headSha === pr.headSha
      && (await this.unchanged(stored.family.checks, readRuns)).unchanged
      && (await this.unchanged(stored.family.statuses, readStatuses)).unchanged;
    const reviews = reviewsSame ? NOT_READ : await this.allPages(readReviews, PAGE_BOUND.reviews);
    // P2b-5: over budget, checks wait; an unread family is partial, so the
    // rollup can't become passing from it.
    const runs = deferChecks || checksSame ? NOT_READ : await this.allPages(readRuns, PAGE_BOUND.checks);
    const statuses = deferChecks || checksSame ? NOT_READ : await this.allPages(readStatuses, PAGE_BOUND.statuses);
    const review = reviewRollup(reviews.items, pr.requestedReviewers, pr.requestedTeams);
    const checks = checksSummary(runs.items, statuses.items, { checks: runs.coverage, statuses: statuses.coverage }, { runs: runs.total, statuses: statuses.total });
    const verifiedAt = this.now().toISOString();
    const family = (coverage: FamilyCoverage): PrFamilyRecord => ({ coverage, verifiedAt, readStartedAt: startedAt });
    // P2b-8: a family read completely keeps a validator per page.
    const validated = (read: { coverage: FamilyCoverage; pages: PrPageValidator[] | null; lastPageItems: number }): PrFamilyRecord =>
      (read.pages ? { ...family(read.coverage), pages: read.pages, lastPageItems: read.lastPageItems } : family(read.coverage));
    const reverified = (record: PrFamilyRecord | undefined): PrFamilyRecord => ({ ...record!, verifiedAt, readStartedAt: startedAt });
    const families: PrFamilies = {
      pr: family("complete"), reviews: validated(reviews), checks: validated(runs), statuses: validated(statuses),
    };
    const unchanged: NonNullable<RefreshedPullRequest["unchanged"]> = {
      ...(reviewsSame ? { reviews: reverified(stored!.family.reviews) } : {}),
      ...(checksSame ? { checks: reverified(stored!.family.checks), statuses: reverified(stored!.family.statuses) } : {}),
    };
    const title = cut(pr.title.trim() || `Pull request #${pr.number}`, 1_024);
    const headLabel = cut(pr.headLabel, 512);
    const baseRef = cut(pr.baseRef, 512);
    return {
      write: {
        bindingId, repositoryId: ref.repositoryId, nodeId: pr.nodeId, number: pr.number, title: title.value, htmlUrl: pr.htmlUrl,
        state: prState(pr), headLabel: headLabel.value, baseRef: baseRef.value, headSha: pr.headSha,
        authorId: pr.author?.id ?? null, authorLogin: pr.author?.login ?? null, mergedById: pr.mergedBy?.id ?? null, mergedByLogin: pr.mergedBy?.login ?? null,
        commits: pr.commits, additions: pr.additions, deletions: pr.deletions, changedFiles: pr.changedFiles,
        mergeableState: mergeableState(pr.mergeableState), approvals: review.approvals, changesRequested: review.changesRequested,
        pendingRequests: review.pendingRequests, reviewersTruncated: review.truncated, checksRollup: checks.rollup, checksTotal: checks.total,
        checksFailing: checks.failing, checksTruncated: checks.truncated,
        truncatedFields: [title.truncated && "title", headLabel.truncated && "head_label", baseRef.truncated && "base_ref", checks.namesTruncated && "check_name"]
          .filter((f): f is string => Boolean(f)),
        family: families, sourceCreatedAt: pr.createdAt, sourceUpdatedAt: pr.updatedAt, mergedAt: pr.mergedAt, closedAt: pr.closedAt,
      },
      reviewers: review.rows,
      checks: checks.rows,
      ...(deferChecks ? { checksDeferred: true } : {}),
      ...(reviewsSame || checksSame ? { unchanged } : {}),
    };
  }

  /** A bounded, fully paged family read: complete only when it reached the
   *  last page inside the bound; denied when the permission is missing. A
   *  complete read keeps a validator per page (P2b-8), unless a page had none. */
  private async allPages<T>(read: PageRead<T>, bound: number) {
    const items: T[] = [];
    let total = 0;
    let page: string | null = null;
    const pages: PrPageValidator[] = [];
    let validators = true;
    try {
      for (let n = 0; n < bound; n += 1) {
        const answer = await read(page, null);
        if (answer.notModified) return { ...NOT_READ, items, total };
        items.push(...answer.value.items);
        total = answer.value.totalCount ?? items.length;
        if (answer.etag && answer.etag.length <= MAX_ETAG && (page === null || page.length <= MAX_PAGE_TOKEN)) pages.push({ page, etag: answer.etag });
        else validators = false;
        page = answer.value.next;
        if (page === null) {
          return { items, total: Math.max(total, items.length), coverage: "complete" as FamilyCoverage, pages: validators ? pages : null, lastPageItems: answer.value.items.length };
        }
      }
      return { items, total: Math.max(total, items.length), coverage: "partial" as FamilyCoverage, pages: null, lastPageItems: 0 };
    } catch (error) {
      if (error instanceof GitHubProviderError && error.kind === "forbidden") return { ...NOT_READ, coverage: "denied" as FamilyCoverage };
      throw error;
    }
  }

  /**
   * § 3.3: a family is unchanged only when it was read completely, every
   * stored page answers 304, and its last page held fewer than 100 items (so
   * no page can have been added). It stops at the first page that changed.
   * `requests` counts the answers other than 304 (GitHub doesn't count 304s).
   */
  private async unchanged<T>(record: PrFamilyRecord | undefined, read: PageRead<T>): Promise<{ unchanged: boolean; requests: number }> {
    if (!record?.pages?.length || record.coverage !== "complete" || (record.lastPageItems ?? PER_PAGE) >= PER_PAGE) return { unchanged: false, requests: 0 };
    for (const validator of record.pages) {
      try {
        if (!(await read(validator.page, validator.etag)).notModified) return { unchanged: false, requests: 1 };
      } catch (error) {
        // A refusal is the full read's to record (§ 3.6).
        if (error instanceof GitHubProviderError && error.kind === "forbidden") return { unchanged: false, requests: 0 };
        throw error;
      }
    }
    return { unchanged: true, requests: 0 };
  }

  /**
   * P2b-6: an open pull request's checks, re-read conditionally on their
   * stored validators (per page since P2b-8). `unchanged` only when both
   * families are; anything else (including no validators) asks for a refresh.
   */
  async recheck(installationId: number, pr: { repositoryId: number; headSha: string; family: PrFamilies }, signal: AbortSignal): Promise<{ unchanged: boolean; requests: number }> {
    const runs = await this.unchanged(pr.family.checks, (page, etag) => this.github.listCheckRuns(installationId, pr.repositoryId, pr.headSha, page, etag, signal));
    if (!runs.unchanged) return runs;
    return this.unchanged(pr.family.statuses, (page, etag) => this.github.listCommitStatuses(installationId, pr.repositoryId, pr.headSha, page, etag, signal));
  }

  /** Stores a refreshed pull request under the caller's board lock; the
   *  caller has checked exclusions. Returns the row's ID. A stored change of
   *  state or checks writes its activity on the issues it links (FIX-17);
   *  links the caller adds afterwards record their own. */
  async store(tx: GitHubImportTransaction, organizationId: string, boardId: string, r: RefreshedPullRequest): Promise<string> {
    const stored = await tx.pulls.findPullRequest(organizationId, boardId, r.write.repositoryId, r.write.nodeId);
    // An older read never replaces a newer one.
    const newer = stored?.family.pr && stored.family.pr.readStartedAt > (r.write.family.pr?.readStartedAt ?? "");
    const merged = stored ? keepKnown(stored, r) : { write: r.write, keepReviews: false, keepChecks: false };
    const prId = newer ? stored!.id : await tx.pulls.upsertPullRequest(organizationId, boardId, merged.write);
    if (!newer) {
      if (!merged.keepReviews) await tx.pulls.replaceReviewers(organizationId, boardId, prId, r.reviewers);
      if (!merged.keepChecks) await tx.pulls.replaceChecks(organizationId, boardId, prId, r.write.headSha, r.checks);
      if (stored) await this.activity.recordStateChange(tx, organizationId, boardId, prId, stored.state, merged.write.state);
      await this.activity.announceChecks(tx, organizationId, boardId, prId);
    }
    return prId;
  }
}

/**
 * § 3.6: a provider refusal keeps the last known values with their time. A
 * denied reviews read keeps the stored reviewers and counts; a denied check
 * runs or statuses read keeps the stored checks, rollup and rows while the
 * head is unchanged. The denied family reports `denied` with its old time.
 * P2b-8: a family unchanged on GitHub keeps them the same way, with its
 * re-verified record.
 */
function keepKnown(stored: StoredPullRequest, r: RefreshedPullRequest): { write: PullRequestWrite; keepReviews: boolean; keepChecks: boolean } {
  const { write } = r;
  const checksDeferred = r.checksDeferred === true;
  const same = r.unchanged ?? {};
  const denied = (record: PrFamilyRecord | undefined) => record?.coverage === "denied";
  // P2b-5: deferred checks keep the last known ones too, marked partial.
  const kept = (old: PrFamilyRecord | undefined, fresh: PrFamilyRecord | undefined): PrFamilyRecord | undefined =>
    old ? { ...old, coverage: denied(fresh) ? "denied" : checksDeferred && fresh?.coverage === "partial" ? "partial" : old.coverage } : fresh;
  const keepReviews = (denied(write.family.reviews) || same.reviews !== undefined) && stored.family.reviews !== undefined;
  const keepChecks = (checksDeferred || denied(write.family.checks) || denied(write.family.statuses) || same.checks !== undefined) && stored.headSha === write.headSha
    && (stored.family.checks !== undefined || stored.family.statuses !== undefined);
  let next = write;
  if (keepReviews) {
    next = {
      ...next, approvals: stored.approvals, changesRequested: stored.changesRequested, pendingRequests: stored.pendingRequests,
      reviewersTruncated: stored.reviewersTruncated, family: { ...next.family, reviews: same.reviews ?? kept(stored.family.reviews, write.family.reviews) },
    };
  }
  if (keepChecks) {
    next = {
      ...next, checksRollup: stored.checksRollup, checksTotal: stored.checksTotal, checksFailing: stored.checksFailing, checksTruncated: stored.checksTruncated,
      truncatedFields: [...next.truncatedFields.filter((f) => f !== "check_name"), ...stored.truncatedFields.filter((f) => f === "check_name")],
      family: {
        ...next.family,
        checks: same.checks ?? kept(stored.family.checks, write.family.checks),
        statuses: same.statuses ?? kept(stored.family.statuses, write.family.statuses),
      },
    };
  }
  return { write: next, keepReviews, keepChecks };
}
