// Deleting an unlinked binding on the J1 runtime (docs/design/board-github.md
// § G2 contract, Routes: unlink `delete`). Under the workspace, board and
// binding locks, the binding's pull requests go from the board's own
// storage (their links, reviewers and checks cascade), then the binding
// from Postgres. Billing-exempt; never calls GitHub. Since GitHub imports
// were removed (docs/design/board-github-imports-removed.md, PR 5a) a
// binding has no copies left to delete.
//
// S1k-5f (docs/design/board-storage-sqlite-r2.md section 15.7): the
// deletion goes in the board's own storage, compacted on a bucket board; the
// binding deletion goes in Postgres, rechecked under its lock. Deleting
// again is harmless.
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardJobFence } from "./board-job-ports";
import type { BoardJobPages } from "./board-job-pages";
import { GITHUB_UNLINK_JOB_KIND, GITHUB_UNLINK_JOB_VERSION, type GitHubBindingRepository } from "./board-github-ports";

function parsePayload(value: unknown): { bindingId: string; generation: bigint } {
  const p = value as Record<string, unknown> | null;
  if (typeof p?.bindingId === "string" && p.bindingId.length > 0 && typeof p.generation === "string" && /^[1-9][0-9]{0,18}$/.test(p.generation)) {
    return { bindingId: p.bindingId, generation: BigInt(p.generation) };
  }
  throw new BoardJobPayloadError();
}

export class BoardGitHubUnlinkConsumer implements BoardJobConsumer {
  readonly kind = GITHUB_UNLINK_JOB_KIND;
  readonly payloadVersions = [GITHUB_UNLINK_JOB_VERSION] as const;

  constructor(private readonly deps: {
    /** S1k-5f: the deletion in the board's own storage, the binding in Postgres. */
    pages: BoardJobPages;
    bindings: Pick<GitHubBindingRepository, "findById">;
  }) {}

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const { job } = slice;
    const org = job.organizationId;
    const payload = parsePayload(job.payload);
    const binding = await this.deps.bindings.findById(org, payload.bindingId);
    // Gone already (deleted, or with its board): nothing is left to remove.
    if (!binding) return { kind: "done" };
    if (binding.status !== "removing" || binding.generation !== payload.generation) return { kind: "cancel", code: "BOARD_GITHUB_BINDING_CHANGED" };
    const fence: BoardJobFence = { jobId: job.id, owner: job.leaseOwner ?? "", epoch: job.leaseEpoch };
    const changed = (live: { status: string; generation: bigint }) => live.status !== "removing" || live.generation !== payload.generation;
    const CHANGED: BoardJobOutcome = { kind: "cancel", code: "BOARD_GITHUB_BINDING_CHANGED" };
    // Set by the board part (which a bucket write may run again), read by the control part.
    let outcome: BoardJobOutcome = { kind: "yield", cursor: null };
    let deleted = false;
    await this.deps.pages.apply(org, binding.boardId, fence, null, async (tx) => {
      deleted = false;
      await tx.boards.lockOrganization(org);
      await tx.boards.lockBoard(org, binding.boardId);
      const live = await tx.bindings.lockById(org, binding.id);
      if (!live) { outcome = { kind: "done" }; return; }
      if (changed(live)) { outcome = CHANGED; return; }
      await tx.pulls.deleteBindingPullRequests(org, binding.boardId, binding.id);
      deleted = true;
    }, async (tx) => {
      if (!deleted) return;
      // The binding is a control-plane row: rechecked under its lock in Postgres.
      const live = await tx.bindings.lockById(org, binding.id);
      if (!live) { outcome = { kind: "done" }; return; }
      if (changed(live)) { outcome = CHANGED; return; }
      await tx.bindings.deleteBinding(org, binding.id);
      outcome = { kind: "done" };
    }, { compact: true });
    // The deletion's cursor committed only for the lease holder (apply throws otherwise).
    return outcome;
  }
}
