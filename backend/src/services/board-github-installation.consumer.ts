// Installation lifecycle (docs/design/board-github.md § G3 contract) on the
// J1 runtime: applies an account's stored installation deliveries in
// receipt order. It never fetches content and runs while billing is
// blocked; only unsuspend and accepted permissions call GitHub, to verify
// the installation as Check now does. Each delivery's writes and its
// processed mark commit together under the job's lease fence, so a worker
// that lost its lease can't publish account state.
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardJobFence } from "./board-job-ports";
import { installationFacts } from "./board-github-facts";
import { queueDeliverySweep } from "./board-github-delivery-sweep";
import {
  GITHUB_INSTALLATION_JOB_KIND, GITHUB_INSTALLATION_JOB_VERSION, GitHubProviderError,
  type GitHubAccountRecord, type GitHubAccountRepository, type GitHubAppPort, type GitHubDeliveryRepository, type GitHubInstallationFacts,
  type GitHubLifecycleTransaction, type GitHubLifecycleUnitOfWork, type StoredGitHubDelivery,
} from "./board-github-ports";

/** Deliveries applied per slice. */
const BATCH = 50;

function parsePayload(value: unknown): { accountId: string } {
  const p = value as Record<string, unknown> | null;
  if (typeof p?.accountId === "string" && p.accountId.length > 0 && p.accountId.length <= 128) return { accountId: p.accountId };
  throw new BoardJobPayloadError();
}

class LeaseLost extends Error {
  constructor() {
    super("Job lease lost");
    this.name = "LeaseLost";
  }
}

/** What GitHub said about an unsuspended installation, decided before the transaction. */
type Verification = { verified: GitHubInstallationFacts } | { removed: string };

export class BoardGitHubInstallationConsumer implements BoardJobConsumer {
  readonly kind = GITHUB_INSTALLATION_JOB_KIND;
  readonly payloadVersions = [GITHUB_INSTALLATION_JOB_VERSION] as const;
  private readonly now: () => Date;

  constructor(private readonly deps: {
    github: Pick<GitHubAppPort, "appId" | "getInstallation">;
    uow: GitHubLifecycleUnitOfWork;
    deliveries: Pick<GitHubDeliveryRepository, "pendingLifecycle">;
    accounts: Pick<GitHubAccountRepository, "find">;
    now?: () => Date;
  }) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const { job } = slice;
    const org = job.organizationId;
    const { accountId } = parsePayload(job.payload);
    // A disconnected account took its deliveries with it.
    const account = await this.deps.accounts.find(org, accountId);
    if (!account) return { kind: "done" };
    const fence: BoardJobFence = { jobId: job.id, owner: job.leaseOwner ?? "", epoch: job.leaseEpoch };
    const pending = await this.deps.deliveries.pendingLifecycle(org, accountId, BATCH);
    let applied = 0;
    try {
      for (const delivery of pending) {
        // J1's slice budget: after committed progress, the rest waits.
        if (applied > 0 && this.now().getTime() >= slice.deadline) return { kind: "yield", cursor: null };
        let verification: Verification | null = null;
        if (delivery.event === "installation" && (delivery.action === "unsuspend" || delivery.action === "new_permissions_accepted")) {
          verification = await this.verify(account);
        }
        await this.deps.uow.run(async (tx) => {
          await this.apply(tx, account, delivery, verification);
          await tx.deliveries.markProcessed(org, [delivery.id]);
          await queueDeliverySweep(tx.jobs, org, this.now());
          if (!await tx.jobs.checkpoint(fence, null)) throw new LeaseLost();
        });
        applied += 1;
      }
    } catch (error) {
      if (error instanceof LeaseLost) return { kind: "retry", code: "BOARD_JOB_LEASE_LOST" };
      // GitHub couldn't confirm an unsuspend: try again later, in order.
      if (error instanceof GitHubProviderError) return { kind: "retry", code: "BOARD_GITHUB_UNAVAILABLE" };
      throw error;
    }
    return pending.length === BATCH ? { kind: "yield", cursor: null } : { kind: "done" };
  }

  private async apply(tx: GitHubLifecycleTransaction, account: GitHubAccountRecord, delivery: StoredGitHubDelivery, verification: Verification | null): Promise<void> {
    const org = account.organizationId;
    if (delivery.event === "installation_repositories") {
      if (delivery.action !== "removed") return;
      for (const binding of await tx.bindings.listLiveForAccountRepositories(org, account.id, delivery.repositoryIds)) {
        await tx.bindings.pause(org, binding.id, binding.generation, "access", "BOARD_GITHUB_ACCESS_LOST");
      }
      return;
    }
    if (verification) {
      if ("verified" in verification) await tx.accounts.verify(org, account.id, verification.verified);
      else await tx.accounts.markUnverified(org, account.id, "removed", verification.removed);
      return;
    }
    if (delivery.action === "deleted") await tx.accounts.markUnverified(org, account.id, "removed", "GITHUB_INSTALLATION_REMOVED");
    if (delivery.action === "suspend") await tx.accounts.markUnverified(org, account.id, "suspended", "GITHUB_INSTALLATION_SUSPENDED");
  }

  /** Check now's verification, outside any transaction: GitHub's answer decides. */
  private async verify(account: GitHubAccountRecord): Promise<Verification> {
    try {
      const installation = await this.deps.github.getInstallation(account.installationId);
      if (installation.appId !== this.deps.github.appId) return { removed: "GITHUB_APP_MISMATCH" };
      return { verified: installationFacts(installation, this.now()) };
    } catch (error) {
      if (error instanceof GitHubProviderError && error.kind === "not_found") return { removed: "GITHUB_INSTALLATION_REMOVED" };
      throw error;
    }
  }
}
