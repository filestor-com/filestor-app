// Board comments and activity (M1d; docs/design/board-m1-domain.md § Access
// and billing matrix, § Lifecycle, ownership and acceptance). Editors and
// managers comment and edit their own comments; a live author with read
// access may redact their own comment even after demotion; admins and owners
// may redact any comment, including a departed author's. Redaction is
// irreversible, billing-exempt and allowed on archived work.
import type { BoardPersistence } from "./board-persistence";
import type { BoardWriteOptions } from "./board-store-ports";
import { BOARD_COMMENT_LIMIT, BOARD_COMMENT_MAX_BYTES, BOARD_PAGE_DEFAULT } from "@filestor/shared/boards";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import type { BoardAccessService, ReadableBoard } from "./board-access.service";
import { cursorId, cursorRank, cursorTimestamp, decodeCursor, encodeCursor, filterDigest } from "./board-cursor";
import { BOARD_COMMENT_CONFLICT_MESSAGE, BoardError } from "./board-errors";
import type { BoardActivityRecord, BoardAuditRequest, BoardCommentIntent, BoardCommentReadRepository, BoardCommentRecord, BoardIssueReadRecord, BoardIssueRecord, BoardReadRepository, BoardRecord, BoardTransaction, BoardUnitOfWork, WorkAttribution } from "./board-ports";
import { BOARD_ROLE_POLICY, liveBoardTier, type BoardRoleTier } from "./board-access.service";
import { runIdempotent, type IdempotentOutcome } from "./board-receipts";
import { pageSize } from "./board.service";
import type { RequestContext } from "./request-context";

export interface CommentPageResult {
  items: BoardCommentRecord[];
  nextCursor: string | null;
}

export interface ActivityPageResult {
  items: BoardActivityRecord[];
  nextCursor: string | null;
}

export interface QuestionAnswerResult {
  board: BoardRecord;
  issue: BoardIssueReadRecord;
  status: number;
  replayed: boolean;
}

export interface CommentMutationResult {
  comment: BoardCommentRecord;
  status: number;
  replayed: boolean;
}

function validBody(value: string): string {
  if (typeof value !== "string" || value.trim() === "" || Buffer.byteLength(value, "utf8") > BOARD_COMMENT_MAX_BYTES) {
    throw new BoardError("BOARD_INVALID_INPUT", `Comments must be 1–${BOARD_COMMENT_MAX_BYTES} bytes of text`);
  }
  return value;
}

function validRevision(value: string): bigint {
  if (!/^[1-9]\d{0,18}$/.test(value)) throw new BoardError("BOARD_INVALID_INPUT", "Invalid expected revision");
  return BigInt(value);
}

export class BoardCommentService {
  constructor(
    private readonly reads: BoardReadRepository,
    private readonly comments: BoardCommentReadRepository,
    private readonly access: BoardAccessService,
    private readonly persistence: BoardPersistence,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The board's unit of work for its storage mode (S1k-3a); an unknown
   *  board is not found. */
  private async boardUow(organizationId: string, boardId: string, options?: BoardWriteOptions): Promise<BoardUnitOfWork> {
    const uow = await this.persistence.forBoard(organizationId, boardId, options);
    if (!uow) throw new BoardError("BOARD_NOT_FOUND");
    return uow;
  }

  /** A content-free audit row in the mutation's transaction: IDs only,
   *  never the comment text. */
  private async audit(tx: BoardTransaction, ctx: RequestContext, request: BoardAuditRequest, action: string, commentId: string, boardId: string, issueId: string) {
    await tx.audit.insert({
      id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id,
      actorRole: ctx.member.role, action, targetType: "board_comment", targetId: commentId,
      metadata: principalAuditMetadata(ctx, { boardId, issueId }), ipAddress: request.ipAddress, userAgent: request.userAgent,
    });
  }

  /** The readable board and an existing issue on it. */
  private async readableIssue(ctx: RequestContext, boardId: string, issueId: string): Promise<ReadableBoard> {
    const readable = await this.access.readableBoard(ctx, boardId);
    const issue = await this.reads.findIssue(readable.actor.organizationId, boardId, issueId, BOARD_ROLE_POLICY);
    if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    return readable;
  }

  /** Oldest first by default; `order: "desc"` (newest first) joins the
   *  cursor digest, so a cursor never switches direction. */
  async listComments(ctx: RequestContext, boardId: string, issueId: string, input: { limit?: number; cursor?: string; order?: "asc" | "desc" }): Promise<CommentPageResult> {
    const readable = await this.readableIssue(ctx, boardId, issueId);
    const size = pageSize(input.limit ?? BOARD_PAGE_DEFAULT);
    const order = input.order ?? "asc";
    const digest = filterDigest({ list: "comments", boardId, issueId, order });
    const after = decodeCursor(input.cursor, digest, 2);
    const rows = await this.comments.listComments(readable.actor.organizationId, boardId, issueId,
      after ? { createdAt: cursorTimestamp(after[0]!), id: cursorId(after[1]!) } : null, size + 1, order);
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    return { items: page, nextCursor: rows.length > size && last ? encodeCursor([last.createdAtKey, last.id], digest) : null };
  }

  /** One readable comment (§ 4.4, used by agent workflows). */
  async getComment(ctx: RequestContext, boardId: string, issueId: string, commentId: string): Promise<BoardCommentRecord> {
    const readable = await this.readableIssue(ctx, boardId, issueId);
    const comment = await this.comments.findComment(readable.actor.organizationId, boardId, issueId, commentId);
    if (!comment) throw new BoardError("BOARD_COMMENT_NOT_FOUND");
    return comment;
  }

  async listActivity(ctx: RequestContext, boardId: string, issueId: string, input: { limit?: number; cursor?: string }): Promise<ActivityPageResult> {
    const readable = await this.readableIssue(ctx, boardId, issueId);
    const size = pageSize(input.limit ?? BOARD_PAGE_DEFAULT);
    const digest = filterDigest({ list: "activity", boardId, issueId });
    const after = decodeCursor(input.cursor, digest, 1);
    const rows = await this.comments.listActivity(readable.actor.organizationId, boardId, issueId, after ? cursorRank(after[0]!) : null, size + 1);
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    return { items: page, nextCursor: rows.length > size && last ? encodeCursor([last.sequence.toString()], digest) : null };
  }

  private async finish(ctx: RequestContext, boardId: string, issueId: string, outcome: IdempotentOutcome<string>): Promise<CommentMutationResult> {
    const commentId = outcome.replayed ? outcome.result.ids.commentId : outcome.value;
    const readable = await this.access.readableBoard(ctx, boardId);
    const comment = commentId ? await this.comments.findComment(readable.actor.organizationId, boardId, issueId, commentId) : null;
    if (!comment) throw new BoardError("BOARD_COMMENT_NOT_FOUND");
    return { comment, status: outcome.replayed ? outcome.result.status : outcome.status, replayed: outcome.replayed };
  }

  /** Locks the board and issue, then rechecks the actor's live authority
   *  under that lock (docs/design/board-m1-domain.md): the current role and
   *  board readability, so a demotion, a board made restricted or a lost
   *  group grant committed before the lock refuses the mutation. Returns the
   *  live tier for the use case's own authority check. */
  private async lockLiveIssue(tx: BoardTransaction, ctx: RequestContext, boardId: string, issueId: string, allowArchived: boolean): Promise<{ tier: BoardRoleTier; issue: BoardIssueRecord }> {
    const organizationId = ctx.organizationId;
    const board = await tx.boards.lockBoard(organizationId, boardId);
    if (!board) throw new BoardError("BOARD_NOT_FOUND");
    const tier = await liveBoardTier(tx.receipts, ctx);
    const scope = tier === "viewer" ? { kind: "viewer" as const, userId: ctx.user.id } : { kind: "all" as const };
    if (!(await tx.reads.findBoard(organizationId, boardId, scope))) throw new BoardError("BOARD_NOT_FOUND");
    if (!allowArchived && board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
    const issue = await tx.issues.lockIssue(organizationId, boardId, issueId);
    if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    if (!allowArchived && issue.archivedAt !== null) throw new BoardError("BOARD_ISSUE_ARCHIVED");
    return { tier, issue };
  }

  /**
   * Creates a comment or a question (board-work-tracking § 4.4), under the
   * issue lock: a question becomes the issue's open question and replaces an
   * older one (recorded as replaced, not answered); a plain comment by anyone
   * other than the open question's author answers it (recorded as a reply).
   * The asker's own comments leave it open.
   */
  async createComment(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, issueId: string, body: string, intent: BoardCommentIntent = "comment"): Promise<CommentMutationResult> {
    const { actor } = await this.access.readableBoard(ctx, boardId);
    if (actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    const text = validBody(body);
    const id = crypto.randomUUID();
    // `intent` joins the receipt only when it is a question, so earlier
    // comment receipts keep their hash.
    const payload = intent === "question" ? { boardId, issueId, body: text, intent } : { boardId, issueId, body: text };
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "comment.create", requestKey, payload, this.now, async (tx) => {
      const { tier, issue } = await this.lockLiveIssue(tx, ctx, boardId, issueId, false);
      if (tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
      if (await tx.comments.countComments(actor.organizationId, boardId, issueId) >= BOARD_COMMENT_LIMIT) {
        throw new BoardError("BOARD_LIMIT", `This issue has reached its limit of ${BOARD_COMMENT_LIMIT.toLocaleString("en-US")} comments`);
      }
      await tx.comments.insertComment(actor.organizationId, boardId, issueId, id, actor.userId, text, { work, intent });
      const openId = issue.work.openQuestionCommentId;
      if (intent === "question") {
        if (openId) await tx.comments.resolveQuestion(actor.organizationId, boardId, issueId, openId, "replaced", "replaced", actor.userId);
        await tx.issues.setOpenQuestion(actor.organizationId, boardId, issueId, id);
      } else if (openId) {
        const open = await tx.comments.lockComment(actor.organizationId, boardId, issueId, openId);
        if (open && open.authorUserId !== actor.userId) {
          await tx.comments.resolveQuestion(actor.organizationId, boardId, issueId, openId, "answered", "reply", actor.userId);
          await tx.issues.setOpenQuestion(actor.organizationId, boardId, issueId, null);
        }
      }
      await tx.issues.insertActivity(actor.organizationId, boardId, issueId, actor.userId, "comment_created", [], work);
      await tx.issues.markWork(actor.organizationId, boardId, issueId, actor.userId, work);
      await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardCommentCreate, id, boardId, issueId);
      return { status: 201, ids: { boardId, issueId, commentId: id }, value: id };
    });
    return this.finish(ctx, boardId, issueId, outcome);
  }

  /** Own comments only, by editors and managers; a stale revision conflicts. */
  async editComment(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, issueId: string, commentId: string, body: string, expectedBodyRev: string): Promise<CommentMutationResult> {
    const { actor } = await this.access.readableBoard(ctx, boardId);
    if (actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    const text = validBody(body);
    const expected = validRevision(expectedBodyRev);
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "comment.update", requestKey, { boardId, issueId, commentId, body: text, expected: expectedBodyRev }, this.now, async (tx) => {
      if ((await this.lockLiveIssue(tx, ctx, boardId, issueId, false)).tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
      const comment = await tx.comments.lockComment(actor.organizationId, boardId, issueId, commentId);
      if (!comment) throw new BoardError("BOARD_COMMENT_NOT_FOUND");
      if (comment.authorUserId !== actor.userId) throw new BoardError("BOARD_FORBIDDEN");
      if (comment.redactedAt !== null) throw new BoardError("BOARD_COMMENT_REDACTED");
      if (comment.bodyRev !== expected) {
        throw new BoardError("BOARD_FIELD_CONFLICT", BOARD_COMMENT_CONFLICT_MESSAGE, { fields: { body: { value: comment.body, revision: comment.bodyRev.toString() } } });
      }
      if (comment.body !== text) {
        await tx.comments.updateBody(actor.organizationId, boardId, issueId, commentId, text);
        await tx.issues.insertActivity(actor.organizationId, boardId, issueId, actor.userId, "comment_updated", [], work);
        await tx.issues.markWork(actor.organizationId, boardId, issueId, actor.userId, work);
        await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardCommentUpdate, commentId, boardId, issueId);
      }
      return { status: 200, ids: { boardId, issueId, commentId }, value: commentId };
    });
    return this.finish(ctx, boardId, issueId, outcome);
  }

  /** Live author with read access (any role), or an admin/owner for any
   *  comment. Irreversible; an already-redacted comment returns its
   *  tombstone with no new activity or audit. */
  async redactComment(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, issueId: string, commentId: string, expectedBodyRev: string): Promise<CommentMutationResult> {
    const { actor } = await this.access.readableBoard(ctx, boardId);
    const expected = validRevision(expectedBodyRev);
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId, { compact: true }), ctx, "comment.redact", requestKey, { boardId, issueId, commentId, expected: expectedBodyRev }, this.now, async (tx) => {
      const { tier: liveTier } = await this.lockLiveIssue(tx, ctx, boardId, issueId, true);
      const comment = await tx.comments.lockComment(actor.organizationId, boardId, issueId, commentId);
      if (!comment) throw new BoardError("BOARD_COMMENT_NOT_FOUND");
      if (comment.authorUserId !== actor.userId && liveTier !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      if (comment.redactedAt !== null) return { status: 200, ids: { boardId, issueId, commentId }, value: commentId };
      if (comment.bodyRev !== expected) {
        throw new BoardError("BOARD_FIELD_CONFLICT", BOARD_COMMENT_CONFLICT_MESSAGE, { fields: { body: { value: comment.body, revision: comment.bodyRev.toString() } } });
      }
      await tx.comments.redact(actor.organizationId, boardId, issueId, commentId);
      // Redacting the open question clears the pointer; its stored state
      // stays as it was. Redaction never moves the last-work marker.
      await tx.issues.clearOpenQuestionIf(actor.organizationId, boardId, issueId, commentId);
      await tx.issues.insertActivity(actor.organizationId, boardId, issueId, actor.userId, "comment_redacted", [], work);
      // Content-free and in the same transaction as the redaction.
      await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardCommentRedact, commentId, boardId, issueId);
      return { status: 200, ids: { boardId, issueId, commentId }, value: commentId };
    });
    return this.finish(ctx, boardId, issueId, outcome);
  }

  /**
   * Mark answered (board-work-tracking § 4.4): a live editor or higher on a
   * readable, active board and issue clears the open question only while it
   * is still `commentId` (atomic compare under the issue lock), recording
   * answered/marked, `question_answered` activity and the last-work marker.
   * Already clear is the same desired state (200, nothing written); a newer
   * question is 409 BOARD_QUESTION_CHANGED, so a stale action never clears it.
   */
  async answerQuestion(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, issueId: string, commentId: string): Promise<QuestionAnswerResult> {
    const readable = await this.access.readableBoard(ctx, boardId);
    if (readable.actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "question.answer", requestKey, { boardId, issueId, commentId }, this.now, async (tx) => {
      const { tier, issue } = await this.lockLiveIssue(tx, ctx, boardId, issueId, false);
      if (tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
      const question = await tx.comments.lockComment(ctx.organizationId, boardId, issueId, commentId);
      if (!question || question.intent !== "question") throw new BoardError("BOARD_COMMENT_NOT_FOUND");
      const openId = issue.work.openQuestionCommentId;
      if (openId !== null && openId !== commentId) {
        throw new BoardError("BOARD_QUESTION_CHANGED", undefined, { openQuestionCommentId: openId });
      }
      if (openId === commentId && await tx.issues.clearOpenQuestionIf(ctx.organizationId, boardId, issueId, commentId)) {
        await tx.comments.resolveQuestion(ctx.organizationId, boardId, issueId, commentId, "answered", "marked", ctx.user.id);
        await tx.issues.insertActivity(ctx.organizationId, boardId, issueId, ctx.user.id, "question_answered", [], work);
        await tx.issues.markWork(ctx.organizationId, boardId, issueId, ctx.user.id, work);
        await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardQuestionAnswer, commentId, boardId, issueId);
      }
      return { status: 200, ids: { boardId, issueId, commentId }, value: commentId };
    });
    const current = await this.access.readableBoard(ctx, boardId);
    const issue = await this.reads.findIssue(current.actor.organizationId, boardId, issueId, BOARD_ROLE_POLICY);
    if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    return { board: current.board, issue, status: outcome.replayed ? outcome.result.status : outcome.status, replayed: outcome.replayed };
  }
}
