// A board's layout (docs/design/board-custom-states.md § API): its states in
// board order with their issue counts, and its default view. Any reader of
// the board reads it; an unreadable board is not found. Managers replace the
// states in one idempotent write of the board's file, which moves the issues
// of removed states and advances `layout_rev`, and set the default view the
// same way.
import { liveBoardTier, type BoardAccessService, type ReadableBoard } from "./board-access.service";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { readDefaultView, validateDefaultView, withBoardStates } from "./board-default-view";
import { BoardError } from "./board-errors";
import type { BoardPersistence } from "./board-persistence";
import type { BoardAuditRequest, WorkAttribution } from "./board-ports";
import { runIdempotent } from "./board-receipts";
import { planStatesEdit, validateStatesEdit, validLayoutRev, type ReplaceStatesInput } from "./board-state-edit";
import type { BoardDefaultViewRecord, BoardLayoutReader, BoardLayoutRecord } from "./board-state-ports";
import type { RequestContext } from "./request-context";

export interface BoardLayoutResult {
  readable: ReadableBoard;
  layout: BoardLayoutRecord;
  /** The stored default view without states the board no longer has. */
  defaultView: BoardDefaultViewRecord;
}

export interface BoardLayoutMutationResult extends BoardLayoutResult {
  status: number;
  replayed: boolean;
}

/** `PUT default-view` as the route passes it: shapes only, values unchecked. */
export interface SetDefaultViewInput {
  expectedRev: string;
  sort: string;
  filters: Record<string, unknown>;
}

function layoutResult(readable: ReadableBoard, layout: BoardLayoutRecord): BoardLayoutResult {
  return { readable, layout, defaultView: readDefaultView(layout.storedDefaultView, new Set(layout.states.map((s) => s.id))) };
}

export class BoardLayoutService {
  constructor(
    private readonly layouts: BoardLayoutReader,
    private readonly access: BoardAccessService,
    private readonly persistence: BoardPersistence,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getLayout(ctx: RequestContext, boardId: string): Promise<BoardLayoutResult> {
    const readable = await this.access.readableBoard(ctx, boardId);
    return layoutResult(readable, await this.layouts.readLayout(readable.actor.organizationId, boardId));
  }

  /**
   * Replaces the board's states (§ States): kept states are renamed and
   * reordered, new ones added, and removed ones deleted once their issues,
   * archived ones included, have moved to their `moveTo` state. Each move is
   * a state change by the manager: its revision, state time and the
   * person's fence advance, its place stays, and it gets a `state` activity
   * row. The moves don't mark the issues' last work (an edit of the board's
   * columns isn't work on them), and the edit has one content-free audit
   * event. A removed state also leaves the stored default view. A stale
   * `expectedRev` is BOARD_LAYOUT_CHANGED.
   */
  async replaceStates(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, input: ReplaceStatesInput): Promise<BoardLayoutMutationResult> {
    if (this.access.actor(ctx).tier !== "manager") throw new BoardError("BOARD_FORBIDDEN");
    const readable = await this.access.readableBoard(ctx, boardId);
    if (readable.board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
    const edit = validateStatesEdit(input);
    const uow = await this.persistence.forBoard(ctx.organizationId, boardId);
    if (!uow) throw new BoardError("BOARD_NOT_FOUND");
    const fingerprint = { boardId, expectedRev: input.expectedRev, states: edit.states, removals: edit.removals };
    const outcome = await runIdempotent(uow, ctx, "board.states_update", requestKey, fingerprint, this.now, async (tx) => {
      const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      // Live manager authority inside the write.
      if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      if (board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
      const rev = await tx.states.layoutRev(ctx.organizationId, boardId);
      if (rev !== edit.expectedRev) throw new BoardError("BOARD_LAYOUT_CHANGED", undefined, { rev: rev.toString() });
      const plan = planStatesEdit(await tx.states.listStates(ctx.organizationId, boardId), edit, () => crypto.randomUUID());
      await tx.states.saveStates(ctx.organizationId, boardId, plan.states);
      let moved = 0;
      for (const removal of plan.removals) {
        const issueIds = await tx.issues.moveStateIssues(ctx.organizationId, boardId, removal.id, removal.moveTo.category, removal.moveTo.id);
        for (const issueId of issueIds) {
          await tx.issues.insertActivity(ctx.organizationId, boardId, issueId, ctx.user.id, "fields_updated", ["state"], work);
        }
        moved += issueIds.length;
      }
      await tx.states.deleteStates(ctx.organizationId, boardId, plan.removals.map((r) => r.id));
      if (plan.removals.length > 0) {
        // Keep the stored default view clean: it no longer names a removed state.
        const stored = await tx.states.storedDefaultView(ctx.organizationId, boardId);
        const before = readDefaultView(stored, new Set([...plan.removals.map((r) => r.id), ...plan.states.map((s) => s.id)]));
        const after = withBoardStates(before, new Set(plan.states.map((s) => s.id)));
        if ((after.filters.stateIds?.length ?? 0) !== (before.filters.stateIds?.length ?? 0)) {
          await tx.states.saveDefaultView(ctx.organizationId, boardId, after);
        }
      }
      await tx.states.advanceLayoutRev(ctx.organizationId, boardId);
      await tx.audit.insert({
        id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id, actorRole: ctx.member.role,
        action: AUDIT_ACTIONS.BoardStatesUpdate, targetType: "board", targetId: boardId,
        metadata: principalAuditMetadata(ctx, { states: plan.states.length, added: plan.added, renamed: plan.renamed, removed: plan.removals.length, movedIssues: moved }),
        ipAddress: request.ipAddress, userAgent: request.userAgent,
      });
      return { status: 200, ids: { boardId }, value: boardId };
    });
    return this.mutationResult(readable, boardId, outcome.replayed ? outcome.result.status : outcome.status, outcome.replayed);
  }

  /**
   * Sets the board's default view (§ Default view): its sort and any of the
   * toolbar's filters except search, in the issue list's value domains. A
   * state the board doesn't have is refused (one removed since the caller
   * read the layout changed its revision). Advances `layout_rev`, like a
   * states edit, and writes one content-free audit event. A stale
   * `expectedRev` is BOARD_LAYOUT_CHANGED.
   */
  async setDefaultView(ctx: RequestContext, request: BoardAuditRequest, requestKey: string, boardId: string, input: SetDefaultViewInput): Promise<BoardLayoutMutationResult> {
    if (this.access.actor(ctx).tier !== "manager") throw new BoardError("BOARD_FORBIDDEN");
    const readable = await this.access.readableBoard(ctx, boardId);
    if (readable.board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
    const expectedRev = validLayoutRev(input.expectedRev);
    const view = validateDefaultView(input);
    const uow = await this.persistence.forBoard(ctx.organizationId, boardId);
    if (!uow) throw new BoardError("BOARD_NOT_FOUND");
    const fingerprint = { boardId, expectedRev: input.expectedRev, view };
    const outcome = await runIdempotent(uow, ctx, "board.default_view_update", requestKey, fingerprint, this.now, async (tx) => {
      const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      // Live manager authority inside the write.
      if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      if (board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
      const rev = await tx.states.layoutRev(ctx.organizationId, boardId);
      if (rev !== expectedRev) throw new BoardError("BOARD_LAYOUT_CHANGED", undefined, { rev: rev.toString() });
      const states = new Set((await tx.states.listStates(ctx.organizationId, boardId)).map((s) => s.id));
      if (view.filters.stateIds?.some((id) => !states.has(id))) throw new BoardError("BOARD_INVALID_INPUT", "That status isn't on this board");
      await tx.states.saveDefaultView(ctx.organizationId, boardId, view);
      await tx.states.advanceLayoutRev(ctx.organizationId, boardId);
      await tx.audit.insert({
        id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id, actorRole: ctx.member.role,
        action: AUDIT_ACTIONS.BoardDefaultViewUpdate, targetType: "board", targetId: boardId,
        metadata: principalAuditMetadata(ctx, { sort: view.sort, filters: Object.keys(view.filters).length }),
        ipAddress: request.ipAddress, userAgent: request.userAgent,
      });
      return { status: 200, ids: { boardId }, value: boardId };
    });
    return this.mutationResult(readable, boardId, outcome.replayed ? outcome.result.status : outcome.status, outcome.replayed);
  }

  /** A write's answer, a replay's too: the layout as it is now. */
  private async mutationResult(readable: ReadableBoard, boardId: string, status: number, replayed: boolean): Promise<BoardLayoutMutationResult> {
    const layout = await this.layouts.readLayout(readable.actor.organizationId, boardId);
    return { ...layoutResult(readable, layout), status, replayed };
  }
}
