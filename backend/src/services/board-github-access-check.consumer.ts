// FIX-89: a repository link paused for access resumes once GitHub answers
// for its repository again (docs/design/board-github-access-resume.md). The
// reconcile chain re-arms this check every 15 minutes while the link stays
// paused for access. The check asks for the first page of recently updated
// pull requests, the call and permission reconciliation needs: an answer
// resumes the link, fenced by its generation and by its still being paused
// for access, and committed only while the job still holds its lease, and
// re-arms reconciliation, which lists from the link's last reconciled time.
// A refusal leaves it paused and its pull requests withheld.
import type { BillingWriteGate } from "./access-policy.service";
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardJobFence } from "./board-job-ports";
import { BoardJobLeaseLost } from "./board-job-pages";
import {
  GITHUB_ACCESS_CHECK_JOB_KIND, GITHUB_ACCESS_CHECK_JOB_VERSION, GitHubProviderError,
  type GitHubAccountRepository, type GitHubAppPort, type GitHubBindingRecord, type GitHubBindingRepository, type GitHubControlUnitOfWork,
} from "./board-github-ports";
import { prReconcileJob } from "./board-github-pr-reconcile.consumer";
import { P2Budget, P2_COST } from "./board-github-p2-budget";
import type { BoardReadRepository } from "./board-ports";

const DEFAULT_RATE_WAIT_MS = 60_000;

function parsePayload(value: unknown): { bindingId: string } {
  const p = value as Record<string, unknown> | null;
  if (typeof p?.bindingId === "string" && p.bindingId.length > 0 && p.bindingId.length <= 128) return { bindingId: p.bindingId };
  throw new BoardJobPayloadError();
}

/** Re-arms a paused link's access check (the reconcile chain does). */
export function accessCheckJob(organizationId: string, bindingId: string) {
  return {
    organizationId, kind: GITHUB_ACCESS_CHECK_JOB_KIND, payloadVersion: GITHUB_ACCESS_CHECK_JOB_VERSION,
    payload: { bindingId }, dedupeKey: `access-check:${bindingId}`, rearm: true,
  };
}

export const pausedForAccess = (binding: Pick<GitHubBindingRecord, "status" | "pauseReason"> | null): boolean =>
  binding?.status === "paused" && binding.pauseReason === "access";

export class BoardGitHubAccessCheckConsumer implements BoardJobConsumer {
  readonly kind = GITHUB_ACCESS_CHECK_JOB_KIND;
  readonly payloadVersions = [GITHUB_ACCESS_CHECK_JOB_VERSION] as const;
  private readonly now: () => Date;
  private readonly budget: P2Budget;

  constructor(private readonly deps: {
    github: Pick<GitHubAppPort, "listPullRequestsUpdated">;
    bindings: Pick<GitHubBindingRepository, "findById">;
    accounts: Pick<GitHubAccountRepository, "find" | "setRateLimitedUntil" | "spendP2Budget">;
    reads: Pick<BoardReadRepository, "findBoard">;
    billing: BillingWriteGate;
    uow: GitHubControlUnitOfWork;
    now?: () => Date;
    /** P2b-5: requests per installation and hour (tests lower it). */
    p2RequestsPerHour?: number;
  }) {
    this.now = deps.now ?? (() => new Date());
    this.budget = new P2Budget(deps.accounts, deps.p2RequestsPerHour);
  }

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const org = slice.job.organizationId;
    const { bindingId } = parsePayload(slice.job.payload);
    // Each skip leaves the link paused; the next slot checks again.
    const binding = await this.deps.bindings.findById(org, bindingId);
    if (!binding || !pausedForAccess(binding)) return { kind: "done" };
    const board = await this.deps.reads.findBoard(org, binding.boardId, { kind: "all" });
    if (!board || board.archivedAt !== null) return { kind: "done" };
    if ((await this.deps.billing(org)).blocked) return { kind: "done" };
    const account = binding.accountId ? await this.deps.accounts.find(org, binding.accountId) : null;
    if (!account || account.status !== "active") return { kind: "done" };
    if (account.rateLimitedUntil && account.rateLimitedUntil > this.now()) return { kind: "done" };
    if (!(await this.budget.spend(org, account.id, P2_COST.page)).allowed) return { kind: "done" };
    try {
      await this.deps.github.listPullRequestsUpdated(account.installationId, binding.repositoryId, null, null, slice.signal);
    } catch (error) {
      if (!(error instanceof GitHubProviderError)) throw error;
      switch (error.kind) {
        case "forbidden":
        case "unauthorized":
        case "not_found":
          return { kind: "done" };
        case "rate_limited": {
          const until = error.retryAt && error.retryAt > this.now() ? error.retryAt : new Date(this.now().getTime() + DEFAULT_RATE_WAIT_MS);
          await this.deps.accounts.setRateLimitedUntil(org, account.id, until);
          return { kind: "done" };
        }
        default:
          return { kind: "retry", code: "BOARD_GITHUB_UNAVAILABLE" };
      }
    }
    // The board jobs runtime's commit contract: a worker that lost its lease
    // while GitHub answered writes nothing (the access may have gone again).
    const fence: BoardJobFence = { jobId: slice.job.id, owner: slice.job.leaseOwner ?? "", epoch: slice.job.leaseEpoch };
    try {
      await this.deps.uow.run(async (tx) => {
        if (await tx.bindings.resumeFromAccessPause(org, binding.id, binding.generation)) await tx.jobs.enqueue(prReconcileJob(org, binding.id));
        if (!await tx.jobs.checkpoint(fence, null)) throw new BoardJobLeaseLost();
      });
    } catch (error) {
      if (error instanceof BoardJobLeaseLost) return { kind: "retry", code: "BOARD_JOB_LEASE_LOST" };
      throw error;
    }
    return { kind: "done" };
  }
}
