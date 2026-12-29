// A board's GitHub links: preview, start, unlink and binding status
// (docs/design/board-github.md § G2 contract). Issue imports were removed
// (docs/design/board-github-imports-removed.md): preview and start refuse
// them with 410. A `pull_requests` binding links the repository's pull
// requests to board issues and imports nothing
// (docs/design/board-github-pr-links.md, L1): it keeps the audience gate,
// queues no job and is complete when linked. Workspace admins and owners
// only. The preview names the board's real audience; Start recomputes it
// under the board lock and refuses a changed one, then creates or restarts
// the link and queues its reconciliation in the same transaction. Starting
// needs `importAdmission`, on since G-UI and P3a shipped.
import { createHash } from "node:crypto";
import { GITHUB_BINDING_LIMIT, type GitHubImportPreviewRequest, type GitHubImportStartRequest, type GitHubUnlinkCopies } from "@filestor/shared/board-github";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { BOARD_ROLE_POLICY, liveBoardTier, type BoardAccessService } from "./board-access.service";
import { BoardError } from "./board-errors";
import { BOARD_ISSUE_LIMIT } from "./board-issue-write.service";
import {
  GITHUB_PR_RECONCILE_JOB_KIND, GITHUB_PR_RECONCILE_JOB_VERSION, GITHUB_UNLINK_JOB_KIND, GITHUB_UNLINK_JOB_VERSION,
  GitHubProviderError,
  type GitHubAccountRecord, type GitHubAccountRepository, type GitHubAppPort, type GitHubBindingRecord, type GitHubBindingRepository,
  type GitHubBindingStart, type GitHubImportJobPayload, type GitHubControlTransaction, type GitHubControlUnitOfWork, type GitHubRepositoryDetail,
} from "./board-github-ports";
import type { BoardAudienceRecord, BoardAuditRequest, BoardIssueCountReader, BoardReadRepository, BoardRecord } from "./board-ports";
import type { BoardJobAdmission } from "./board-job-admission.service";
import { peekIdempotent, runIdempotent } from "./board-receipts";
import { queueReconcile } from "./board-github-reconcile";
import type { RequestContext } from "./request-context";

export interface GitHubImportPreviewResult {
  /** The kind of link previewed: an issue import, or `pull_requests`. */
  mode: "issues" | "pull_requests";
  board: BoardRecord;
  account: GitHubAccountRecord;
  repository: GitHubRepositoryDetail;
  audience: BoardAudienceRecord;
  existingBinding: GitHubBindingRecord | null;
  /** Issues an import would skip; always 0 since imports were removed
   *  (docs/design/board-github-imports-removed.md, PR 5a). */
  exclusions: 0;
  boardIssuesRemaining: number;
  previewDigest: string;
  /** G3: Keep synchronized can be chosen. */
  syncAvailable: boolean;
}

export interface GitHubImportStartResult {
  binding: GitHubBindingRecord;
  /** Null for a pull-request link, which queues no import. */
  jobId: string | null;
  replayed: boolean;
}

/** The reviewed facts Start checks against, as a digest: the board and its
 *  audience, and the source. */
function previewDigest(facts: {
  boardId: string; audience: BoardAudienceRecord; accountId: string; repositoryId: number; issueState: string;
  pullRequests: boolean;
}): string {
  return createHash("sha256").update(JSON.stringify([
    facts.boardId, facts.audience.readMode, facts.audience.settingsRev.toString(), facts.audience.groups.map((g) => g.id),
    // The count of issues an import would skip was here; none since imports were removed.
    facts.accountId, facts.repositoryId, facts.issueState, 0,
    // Appended only for a pull-request link, so an import's digest is unchanged.
    ...(facts.pullRequests ? ["pull_requests"] : []),
  ])).digest("hex");
}

/** A GitHub failure while reading the source repository, as the route's error. */
function repositoryError(error: unknown): never {
  if (!(error instanceof GitHubProviderError)) throw error;
  if (error.kind === "not_found" || error.kind === "forbidden") throw new BoardError("BOARD_GITHUB_REPOSITORY_NOT_FOUND");
  if (error.kind === "rate_limited") {
    const seconds = error.retryAt ? Math.max(1, Math.ceil((error.retryAt.getTime() - Date.now()) / 1_000)) : 60;
    throw new BoardError("BOARD_GITHUB_RATE_LIMITED", undefined, { retryAfterSeconds: Math.min(seconds, 3_600) });
  }
  throw new BoardError("BOARD_GITHUB_UNAVAILABLE");
}

export class BoardGitHubImportService {
  private readonly now: () => Date;

  constructor(private readonly deps: {
    github: GitHubAppPort | null;
    access: BoardAccessService;
    reads: BoardReadRepository & BoardIssueCountReader;
    accounts: GitHubAccountRepository;
    bindings: GitHubBindingRepository;
    uow: GitHubControlUnitOfWork;
    jobs: Pick<BoardJobAdmission, "requireConsumer">;
    /** On since G-UI and P3a shipped (§ G2 contract, Admission). */
    importAdmission: boolean;
    /** G3b: the webhook secret is configured, so Keep synchronized works. */
    syncAvailable?: boolean;
    now?: () => Date;
  }) {
    this.now = deps.now ?? (() => new Date());
  }

  async preview(ctx: RequestContext, boardId: string, input: GitHubImportPreviewRequest): Promise<GitHubImportPreviewResult> {
    const board = await this.managedBoard(ctx, boardId);
    refuseImport(input.mode);
    const github = this.github();
    const pullRequests = input.mode === "pull_requests";
    const account = await this.activeAccount(ctx, input.accountId);
    const repository = await this.repository(github, account, input.repositoryId, pullRequests);
    // Counted in the board's file (S1l-3b; a Postgres count saw none), before
    // the transaction, so it never waits for a pool connection while holding
    // one. D8: there is no workspace-wide issue limit.
    const boardCount = await this.deps.reads.countIssues(ctx.organizationId, boardId);
    return this.deps.uow.run(async (tx) => {
      const audience = await tx.reads.audience(ctx.organizationId, boardId, BOARD_ROLE_POLICY);
      if (!audience) throw new BoardError("BOARD_NOT_FOUND");
      return {
        mode: pullRequests ? "pull_requests" : "issues",
        board, account, repository, audience, exclusions: 0,
        existingBinding: await tx.bindings.findLive(ctx.organizationId, boardId, repository.id),
        boardIssuesRemaining: Math.max(0, BOARD_ISSUE_LIMIT - boardCount),
        previewDigest: previewDigest({ boardId, audience, accountId: account.id, repositoryId: repository.id, issueState: input.issueState, pullRequests }),
        syncAvailable: this.deps.syncAvailable === true,
      };
    });
  }

  /** Start (or refresh) a pull-request link: one receipt transaction that rechecks
   *  live authority, the account and the reviewed digest under the board
   *  lock, then writes the binding, its reconciliation and the audit event
   *  together. */
  async start(ctx: RequestContext, request: BoardAuditRequest, requestKey: string, boardId: string, input: GitHubImportStartRequest): Promise<GitHubImportStartResult> {
    if (input.audienceAcknowledged !== true) throw new BoardError("BOARD_INVALID_INPUT");
    await this.managedBoard(ctx, boardId);
    const mode = input.mode ?? "import_once";
    const payload = {
      boardId, accountId: input.accountId, repositoryId: input.repositoryId, issueState: input.issueState,
      previewDigest: input.previewDigest, clearExclusions: input.clearExclusions, mode,
    };
    // A lost-response retry replays its committed receipt before any
    // admission or GitHub check that could now fail.
    const earlier = await peekIdempotent(this.deps.uow, ctx, "board.github_import_start", requestKey, payload);
    if (earlier) return this.replay(ctx, boardId, earlier.ids);
    refuseImport(mode);
    if (!this.deps.importAdmission) throw new BoardError("BOARD_GITHUB_IMPORT_UNAVAILABLE");
    const github = this.github();
    // A pull-request link queues no import; it follows GitHub's webhooks.
    if (!this.deps.syncAvailable) throw new BoardError("BOARD_GITHUB_SYNC_UNAVAILABLE");
    // PRLINK L2: the link's reconciliation re-checks updated pull requests.
    await this.deps.jobs.requireConsumer(GITHUB_PR_RECONCILE_JOB_KIND, GITHUB_PR_RECONCILE_JOB_VERSION);
    const account = await this.activeAccount(ctx, input.accountId);
    // GitHub is read before the transaction: no provider call under a lock.
    const repository = await this.repository(github, account, input.repositoryId, true);
    const outcome = await runIdempotent<{ binding: GitHubBindingRecord; jobId: string | null }, GitHubControlTransaction>(
      this.deps.uow, ctx, "board.github_import_start", requestKey, payload, this.now, async (tx) => {
        const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
        if (!board) throw new BoardError("BOARD_NOT_FOUND");
        if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
        if (board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
        const live = await tx.githubAccounts.find(ctx.organizationId, account.id);
        if (!live) throw new BoardError("BOARD_GITHUB_ACCOUNT_NOT_FOUND");
        if (live.status !== "active") throw new BoardError("BOARD_GITHUB_ACCOUNT_INACTIVE");
        const audience = await tx.reads.audience(ctx.organizationId, boardId, BOARD_ROLE_POLICY);
        if (!audience) throw new BoardError("BOARD_NOT_FOUND");
        const digest = previewDigest({ boardId, audience, accountId: account.id, repositoryId: repository.id, issueState: input.issueState, pullRequests: true });
        if (digest !== input.previewDigest) throw new BoardError("BOARD_GITHUB_PREVIEW_CHANGED");

        const start: GitHubBindingStart = {
          accountId: account.id, repositoryId: repository.id, repositoryNodeId: repository.nodeId, repositoryFullName: repository.fullName,
          repositoryPrivate: repository.private, startedByUserId: ctx.user.id,
        };
        // One binding per repository: a link restarts an earlier link.
        const existing = await tx.bindings.findLive(ctx.organizationId, boardId, repository.id);
        let binding: GitHubBindingRecord;
        if (existing) {
          if (existing.status === "removing") throw new BoardError("BOARD_GITHUB_IMPORT_RUNNING");
          binding = await tx.bindings.restart(ctx.organizationId, existing.id, start);
        } else {
          if (await tx.bindings.countLive(ctx.organizationId, boardId) >= GITHUB_BINDING_LIMIT) throw new BoardError("BOARD_GITHUB_BINDING_LIMIT");
          binding = await tx.bindings.create(ctx.organizationId, boardId, crypto.randomUUID(), start);
        }
        // Linked, and complete: nothing to import. New and updated pull
        // requests follow webhooks and the 15-minute reconciliation;
        // existing ones aren't looked for (PRLINK-9).
        await tx.bindings.finish(ctx.organizationId, binding.id, binding.generation);
        binding = (await tx.bindings.findById(ctx.organizationId, binding.id))!;
        await queueReconcile(tx.jobs, ctx.organizationId, binding.id, this.now());
        await tx.audit.insert({
          id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id, actorRole: ctx.member.role,
          action: AUDIT_ACTIONS.BoardGitHubImportStart, targetType: "board", targetId: boardId,
          metadata: principalAuditMetadata(ctx, { bindingId: binding.id, accountId: account.id, repositoryId: repository.id, generation: binding.generation.toString(), clearedExclusions: false, mode }),
          ipAddress: request.ipAddress, userAgent: request.userAgent,
        });
        const ids: Record<string, string> = { bindingId: binding.id };
        return { status: 202, ids, value: { binding, jobId: null } };
      });
    if (!outcome.replayed) return { ...outcome.value, replayed: false };
    return this.replay(ctx, boardId, outcome.result.ids);
  }

  /**
   * Unlink (G2e): ends the binding's runs and frees its repository slot.
   * `retain` keeps the binding, unlinked. `delete` hands it to the
   * board.github_unlink job, which deletes its pull requests and then the
   * binding. Billing-exempt; never touches GitHub.
   */
  async unlink(ctx: RequestContext, request: BoardAuditRequest, requestKey: string, boardId: string, bindingId: string, copies: GitHubUnlinkCopies): Promise<{ replayed: boolean }> {
    await this.managedBoard(ctx, boardId);
    const payload = { boardId, bindingId, copies };
    const earlier = await peekIdempotent(this.deps.uow, ctx, "board.github_binding_unlink", requestKey, payload);
    if (earlier) return { replayed: true };
    if (copies === "delete") await this.deps.jobs.requireConsumer(GITHUB_UNLINK_JOB_KIND, GITHUB_UNLINK_JOB_VERSION);
    const outcome = await runIdempotent<null, GitHubControlTransaction>(this.deps.uow, ctx, "board.github_binding_unlink", requestKey, payload, this.now, async (tx) => {
      const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      const binding = await tx.bindings.lockById(ctx.organizationId, bindingId);
      if (!binding || binding.boardId !== boardId) throw new BoardError("BOARD_GITHUB_BINDING_NOT_FOUND");
      // Already being removed, or already unlinked with its copies kept: done.
      const settled = binding.status === "removing" || (binding.status === "unlinked" && copies === "retain");
      if (!settled) {
        // G3d: a binding whose access was revoked keeps its pull requests
        // withheld after unlink, so access loss can't become a retained snapshot.
        const account = binding.accountId ? await tx.githubAccounts.find(ctx.organizationId, binding.accountId) : null;
        const accessLost = (binding.status === "paused" && binding.pauseReason === "access")
          || binding.lastErrorCode === "BOARD_GITHUB_ACCESS_LOST" || account?.status === "suspended" || account?.status === "removed";
        const updated = await tx.bindings.unlink(ctx.organizationId, bindingId, copies === "delete" ? "removing" : "unlinked", accessLost);
        if (copies === "delete") {
          const jobPayload: GitHubImportJobPayload = { bindingId, generation: updated.generation.toString() };
          await tx.jobs.enqueue({
            organizationId: ctx.organizationId, kind: GITHUB_UNLINK_JOB_KIND, payloadVersion: GITHUB_UNLINK_JOB_VERSION,
            payload: jobPayload, dedupeKey: `${bindingId}:${updated.generation}`,
          });
        }
        await tx.audit.insert({
          id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id, actorRole: ctx.member.role,
          action: AUDIT_ACTIONS.BoardGitHubBindingUnlink, targetType: "board", targetId: boardId,
          metadata: principalAuditMetadata(ctx, { bindingId, repositoryId: binding.repositoryId, copies }), ipAddress: request.ipAddress, userAgent: request.userAgent,
        });
      }
      return { status: 204, ids: { boardId, bindingId }, value: null };
    });
    return { replayed: outcome.replayed };
  }

  /** A lost-response retry: the binding as it is now, and the same job. */
  private async replay(ctx: RequestContext, boardId: string, ids: Record<string, string>): Promise<GitHubImportStartResult> {
    const binding = ids.bindingId ? await this.deps.bindings.find(ctx.organizationId, boardId, ids.bindingId) : null;
    if (!binding) throw new BoardError("BOARD_GITHUB_BINDING_NOT_FOUND");
    return { binding, jobId: ids.jobId ?? null, replayed: true };
  }

  async list(ctx: RequestContext, boardId: string): Promise<GitHubBindingRecord[]> {
    await this.managedBoard(ctx, boardId);
    return this.deps.bindings.listForBoard(ctx.organizationId, boardId);
  }

  async get(ctx: RequestContext, boardId: string, bindingId: string): Promise<GitHubBindingRecord> {
    await this.managedBoard(ctx, boardId);
    const binding = await this.deps.bindings.find(ctx.organizationId, boardId, bindingId);
    if (!binding) throw new BoardError("BOARD_GITHUB_BINDING_NOT_FOUND");
    return binding;
  }

  /** The board, for a workspace admin or owner who can read it. */
  private async managedBoard(ctx: RequestContext, boardId: string): Promise<BoardRecord> {
    const actor = this.deps.access.actor(ctx);
    if (actor.tier !== "manager") throw new BoardError("BOARD_FORBIDDEN");
    return (await this.deps.access.readableBoard(ctx, boardId)).board;
  }

  private async activeAccount(ctx: RequestContext, accountId: string): Promise<GitHubAccountRecord> {
    const account = await this.deps.accounts.find(ctx.organizationId, accountId);
    if (!account) throw new BoardError("BOARD_GITHUB_ACCOUNT_NOT_FOUND");
    if (account.status !== "active") throw new BoardError("BOARD_GITHUB_ACCOUNT_INACTIVE");
    return account;
  }

  private async repository(github: GitHubAppPort, account: GitHubAccountRecord, repositoryId: number, pullRequests = false): Promise<GitHubRepositoryDetail> {
    let repository: GitHubRepositoryDetail;
    try {
      repository = await github.getRepository(account.installationId, repositoryId);
    } catch (error) {
      return repositoryError(error);
    }
    if (repository.id !== repositoryId) throw new BoardError("BOARD_GITHUB_REPOSITORY_NOT_FOUND");
    // Pull requests don't need GitHub issues turned on.
    if (!repository.hasIssues && !pullRequests) throw new BoardError("BOARD_GITHUB_ISSUES_DISABLED");
    return repository;
  }

  private github(): GitHubAppPort {
    if (!this.deps.github) throw new BoardError("BOARD_GITHUB_DISABLED");
    return this.deps.github;
  }
}

/** Importing GitHub issues was removed (docs/design/board-github-imports-removed.md,
 *  PR 1): only a pull-request link may still be previewed or started. Omitted,
 *  the mode was an issue import. */
function refuseImport(mode: GitHubImportPreviewRequest["mode"]): void {
  if (mode !== "pull_requests") throw new BoardError("BOARD_GITHUB_IMPORT_REMOVED");
}
