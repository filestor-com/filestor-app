// Linked pull requests on a board (docs/design/board-work-tracking.md § 3.8,
// § 3.10): an issue's pull request list for anyone who can read
// the board, and Hide pull request for workspace admins and owners.
// Hiding is billing-exempt, never touches GitHub, and replays from its
// receipt: the pull request row is gone, so the result is content-free.
import type { BoardPersistence } from "./board-persistence";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { liveBoardTier, type BoardAccessService } from "./board-access.service";
import { BoardError } from "./board-errors";
import type {
  BoardPullRequestRepository, GitHubImportTransaction, GitHubImportUnitOfWork, IssueLinkFacts, PullRequestReadRecord,
} from "./board-github-ports";
import type { BoardAuditRequest, WorkAttribution } from "./board-ports";
import { runIdempotent } from "./board-receipts";
import type { RequestContext } from "./request-context";

export interface IssuePullRequestsResult {
  facts: IssueLinkFacts;
  items: PullRequestReadRecord[];
}

export interface PullRequestHideResult {
  repositoryId: number;
  nodeId: string;
  hiddenAt: Date;
  affectedIssueIds: string[];
  hiddenNow: boolean;
  replayed: boolean;
}

export class BoardPullRequestService {
  private readonly now: () => Date;

  constructor(private readonly deps: {
    access: BoardAccessService;
    pulls: Pick<BoardPullRequestRepository, "issueLinkFacts" | "listIssuePullRequests" | "findExclusion" | "existingIssueIds">;
    /** S1k-4a: each board's GitHub unit of work for its storage mode. */
    persistence: BoardPersistence<GitHubImportTransaction>;
    now?: () => Date;
  }) {
    this.now = deps.now ?? (() => new Date());
  }

  /** The board's GitHub unit of work for its storage mode (S1k-4a); an
   *  unknown board is not found. */
  private async boardUow(ctx: RequestContext, boardId: string): Promise<GitHubImportUnitOfWork> {
    // Every write here removes content (a suppressed body, a copy, a pull
    // request): a bucket board's file is compacted before upload, so the
    // removed text leaves no free pages (section 7; Codex review on #684).
    const uow = await this.deps.persistence.forBoard(ctx.organizationId, boardId, { compact: true });
    if (!uow) throw new BoardError("BOARD_NOT_FOUND");
    return uow;
  }

  /** The issue's linked pull requests; a native issue is 404. */
  async list(ctx: RequestContext, boardId: string, issueId: string): Promise<IssuePullRequestsResult> {
    await this.deps.access.readableBoard(ctx, boardId);
    const facts = await this.deps.pulls.issueLinkFacts(ctx.organizationId, boardId, issueId);
    if (!facts) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    return { facts, items: await this.deps.pulls.listIssuePullRequests(ctx.organizationId, boardId, issueId) };
  }

  /**
   * Hide pull request (§ 3.8): in one transaction, the exclusion, the row's
   * deletion (its links, reviewers and checks cascade), a `pr_hidden`
   * activity row on each issue it was linked from, and a content-free audit
   * event. A lost-response retry replays from the receipt and the
   * exclusion, after live authority is checked again.
   */
  async hide(ctx: RequestContext, request: BoardAuditRequest, attribution: WorkAttribution, requestKey: string, boardId: string, prId: string): Promise<PullRequestHideResult> {
    if (this.deps.access.actor(ctx).tier !== "manager") throw new BoardError("BOARD_FORBIDDEN");
    await this.deps.access.readableBoard(ctx, boardId);
    const outcome = await runIdempotent<Omit<PullRequestHideResult, "replayed" | "hiddenNow">, GitHubImportTransaction>(
      await this.boardUow(ctx, boardId), ctx, "board.pull_request_hide", requestKey, { boardId, prId }, this.now, async (tx) => {
        const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
        if (!board) throw new BoardError("BOARD_NOT_FOUND");
        if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
        const affected = await tx.pulls.linkedIssueIds(ctx.organizationId, boardId, prId);
        // Issues before the pull request row (M1 lock order).
        for (const issueId of affected) await tx.issues.lockIssue(ctx.organizationId, boardId, issueId);
        const pr = await tx.pulls.lockPullRequestById(ctx.organizationId, boardId, prId);
        if (!pr) throw new BoardError("BOARD_PULL_REQUEST_NOT_FOUND");
        const hiddenAt = await tx.pulls.exclude(ctx.organizationId, boardId, pr.repositoryId, pr.nodeId, ctx.user.id);
        await tx.pulls.deletePullRequest(ctx.organizationId, boardId, prId);
        for (const issueId of affected) {
          await tx.issues.insertActivity(ctx.organizationId, boardId, issueId, ctx.user.id, "pr_hidden", [], attribution);
        }
        await tx.audit.insert({
          id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id, actorRole: ctx.member.role,
          action: AUDIT_ACTIONS.BoardPullRequestHide, targetType: "board", targetId: boardId,
          metadata: principalAuditMetadata(ctx, { repositoryId: pr.repositoryId, nodeId: pr.nodeId, affectedIssues: affected.length }), ipAddress: request.ipAddress, userAgent: request.userAgent,
        });
        const ids: Record<string, string> = { repositoryId: String(pr.repositoryId), nodeId: pr.nodeId, hiddenAt: hiddenAt.toISOString() };
        affected.forEach((issueId, index) => { ids[`issue${index}`] = issueId; });
        return { status: 200, ids, value: { repositoryId: pr.repositoryId, nodeId: pr.nodeId, hiddenAt, affectedIssueIds: affected } };
      });
    if (!outcome.replayed) return { ...outcome.value, hiddenNow: true, replayed: false };
    const ids = outcome.result.ids;
    const repositoryId = Number(ids.repositoryId);
    const nodeId = ids.nodeId ?? "";
    const exclusion = await this.deps.pulls.findExclusion(ctx.organizationId, boardId, repositoryId, nodeId);
    const stored = Object.entries(ids).filter(([k]) => /^issue\d+$/.test(k)).sort(([a], [b]) => Number(a.slice(5)) - Number(b.slice(5))).map(([, v]) => v);
    return {
      repositoryId, nodeId, hiddenAt: new Date(ids.hiddenAt ?? 0),
      // Issues removed since the hide are omitted (§ 3.8).
      affectedIssueIds: await this.deps.pulls.existingIssueIds(ctx.organizationId, boardId, stored),
      hiddenNow: exclusion !== null,
      replayed: true,
    };
  }
}
