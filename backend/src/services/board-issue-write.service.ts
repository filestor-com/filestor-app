// Board issue mutations (M1c-2; docs/design/board-m1-domain.md § Patch,
// ordering and retry rules). Each runs once per Idempotency-Key in one
// transaction, locking the board and then the issue; replays re-read the
// current issue. Writes name a board state by ID or by category
// (docs/design/board-custom-states.md); board-states.ts decides which.
import type { BoardPersistence } from "./board-persistence";
import type { BoardWriteOptions } from "./board-store-ports";
import { BOARD_PRIORITIES, BOARD_STATE_CODES, BOARD_TITLE_MAX } from "@filestor/shared/boards";
import { BOARD_ROLE_POLICY, liveBoardTier, type BoardAccessService, type ReadableBoard } from "./board-access.service";
import { BoardError } from "./board-errors";
import type { BoardIssueDetail, BoardIssueService } from "./board-issue.service";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import type { BoardAuditRequest, WorkAttribution, BoardIssuePatch, BoardIssueRecord, BoardPriority, BoardStateCode, BoardTransaction, BoardUnitOfWork } from "./board-ports";
import { rebalance, simpleRank } from "./board-rank";
import { BOARD_STATE_ID_PATTERN, chooseState, type BoardStateChoice } from "./board-states";
import { runIdempotent, type IdempotentOutcome } from "./board-receipts";
import type { RequestContext } from "./request-context";

/** Validated fields of a new issue. The state is resolved in the write,
 *  from the board's states (board-states.ts). */
export interface NewIssueFields {
  title: string;
  description: string;
  /** The category asked for; null when only `stateId` names the state.
   *  Neither named: Todo. */
  state: BoardStateCode | null;
  /** The state asked for, when one is named. */
  stateId?: string;
  priority: BoardPriority;
  assigneeMemberId: string | null;
  dueDate: string | null;
}

export interface CreateIssueInput {
  title: string;
  description?: string;
  state?: string;
  stateId?: string;
  priority?: number;
  assigneeMemberId?: string | null;
  dueDate?: string | null;
}

export type IssueFieldName = "title" | "description" | "state" | "stateId" | "priority" | "assigneeMemberId" | "dueDate";

export interface PatchIssueInput {
  set: Partial<Record<IssueFieldName, unknown>>;
  expected: Partial<Record<IssueFieldName, string>>;
}

/** Names the target state by `stateId`, by category in `state`, or both. */
export interface MoveIssueInput {
  state?: string;
  stateId?: string;
  beforeIssueId: string | null;
  expectedStateRev: string;
  expectedOrderRev: string;
}

export interface IssueMutationResult {
  detail: BoardIssueDetail;
  status: number;
  replayed: boolean;
}

/** Admission limits (archived issues count). */
export const BOARD_ISSUE_LIMIT = 10_000;
export const WORKSPACE_ISSUE_LIMIT = 100_000;

const FIELD_REVISION: Record<IssueFieldName, keyof BoardIssueRecord["revisions"]> = {
  title: "title", description: "description", state: "state", stateId: "state", priority: "priority", assigneeMemberId: "assignee", dueDate: "dueDate",
};

/** The field an activity row and the audit name for a changed patch field:
 *  a change of state is `state`, whichever way it was named. */
const ACTIVITY_FIELD: Record<IssueFieldName, string> = {
  title: "title", description: "description", state: "state", stateId: "state", priority: "priority", assigneeMemberId: "assignee", dueDate: "dueDate",
};

function invalid(message: string): never {
  throw new BoardError("BOARD_INVALID_INPUT", message);
}

function validTitle(value: unknown): string {
  if (typeof value !== "string" || /[\r\n]/.test(value)) invalid("Title must be one line");
  const title = (value as string).trim();
  if (title.length < 1 || title.length > BOARD_TITLE_MAX) invalid(`Title must be 1–${BOARD_TITLE_MAX} characters`);
  return title;
}

function validDescription(value: unknown): string {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 65_536) invalid("Description must be at most 64 KiB");
  return value as string;
}

function validState(value: unknown): BoardStateCode {
  if (typeof value !== "string" || !(BOARD_STATE_CODES as readonly string[]).includes(value)) invalid("Unknown state");
  return value as BoardStateCode;
}

function validStateId(value: unknown): string {
  if (typeof value !== "string" || !BOARD_STATE_ID_PATTERN.test(value)) invalid("Invalid state ID");
  return value as string;
}

function validPriority(value: unknown): BoardPriority {
  if (typeof value !== "number" || !(BOARD_PRIORITIES as readonly number[]).includes(value)) invalid("Unknown priority");
  return value as BoardPriority;
}

function validDueDate(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid("Due date must be YYYY-MM-DD");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid("Due date must be a real date");
  return value as string;
}

function validAssignee(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length < 1 || value.length > 128) invalid("Invalid assignee");
  return value as string;
}

function validRevision(value: unknown): bigint {
  if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) invalid("Invalid expected revision");
  return BigInt(value as string);
}

function currentValue(issue: BoardIssueRecord, field: IssueFieldName): unknown {
  return field === "assigneeMemberId" ? issue.assigneeMemberId : issue[field];
}

export class BoardIssueWriteService {
  constructor(
    private readonly issues: BoardIssueService,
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

  /** A content-free audit row in the mutation's transaction: IDs and
   *  changed field names, never values. */
  private async audit(tx: BoardTransaction, ctx: RequestContext, request: BoardAuditRequest, action: string, issueId: string, metadata: Record<string, unknown>) {
    await tx.audit.insert({
      id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id,
      actorRole: ctx.member.role, action, targetType: "board_issue", targetId: issueId, metadata: principalAuditMetadata(ctx, metadata),
      ipAddress: request.ipAddress, userAgent: request.userAgent,
    });
  }

  /** Editors and managers on a readable, non-archived board. */
  private async writer(ctx: RequestContext, boardId: string): Promise<ReadableBoard> {
    const readable = await this.access.readableBoard(ctx, boardId);
    if (readable.actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    if (readable.board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
    return readable;
  }

  private async finish(ctx: RequestContext, boardId: string, outcome: IdempotentOutcome<string>): Promise<IssueMutationResult> {
    const issueId = outcome.replayed ? outcome.result.ids.issueId : outcome.value;
    if (!issueId) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    const detail = await this.issues.getIssue(ctx, boardId, issueId);
    return { detail, status: outcome.replayed ? outcome.result.status : outcome.status, replayed: outcome.replayed };
  }

  /** Locks the board (lock order: organization → board → issues) and checks
   *  it is still writable inside the transaction. */
  /** Locks the board, then rechecks that the actor can still write: a
   *  demotion committed before the lock refuses the mutation. */
  private async lockBoard(tx: BoardTransaction, ctx: RequestContext, boardId: string) {
    const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
    if (!board) throw new BoardError("BOARD_NOT_FOUND");
    if ((await liveBoardTier(tx.receipts, ctx)) === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    if (board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
    return board;
  }

  private async lockIssue(tx: BoardTransaction, organizationId: string, boardId: string, issueId: string) {
    const issue = await tx.issues.lockIssue(organizationId, boardId, issueId);
    if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    if (issue.archivedAt !== null) throw new BoardError("BOARD_ISSUE_ARCHIVED");
    return issue;
  }

  /** A rank for a row placed before `anchor` (or at the end), rebalancing a
   *  local window when there is no gap. */
  private async placeRank(tx: BoardTransaction, organizationId: string, boardId: string, anchor: { id: string; rank: bigint } | null, excludeId: string | null): Promise<bigint> {
    const simple = anchor === null
      ? simpleRank(null, null, await tx.issues.maxRank(organizationId, boardId, excludeId))
      : simpleRank(await tx.issues.predecessorRank(organizationId, boardId, anchor.rank, excludeId), anchor.rank, null);
    if (simple !== null) return simple;
    const ordered = await tx.issues.listRanks(organizationId, boardId, excludeId);
    const position = anchor === null ? ordered.length : ordered.findIndex((row) => row.id === anchor.id);
    const plan = rebalance(ordered, position);
    if (plan.kind === "dense") throw new BoardError("BOARD_ORDER_DENSE");
    if (plan.kind === "rebalance") await tx.issues.setRanks(organizationId, boardId, plan.neighbours);
    return plan.rank;
  }

  /**
   * Inserts new issues inside the caller's transaction, which already holds
   * the organization and board locks: one limit check for the whole batch,
   * board-order ranks appended in order, and a "created" activity row each.
   * Shared by Create issue and Copy into Board, so both use the same
   * counters, ranks and limits. Returns the new IDs in input order.
   */
  async insertIssuesLocked(tx: BoardTransaction, actor: { organizationId: string; userId: string }, boardId: string, issues: ReadonlyArray<NewIssueFields>, work: WorkAttribution): Promise<string[]> {
    const boardCount = await tx.issues.countBoardIssues(actor.organizationId, boardId);
    const workspaceCount = await tx.issues.countWorkspaceIssues(actor.organizationId);
    if (boardCount + issues.length > BOARD_ISSUE_LIMIT) {
      throw new BoardError("BOARD_LIMIT", `This board has reached its limit of ${BOARD_ISSUE_LIMIT.toLocaleString("en-US")} issues`);
    }
    if (workspaceCount + issues.length > WORKSPACE_ISSUE_LIMIT) {
      throw new BoardError("BOARD_LIMIT", `This workspace has reached its limit of ${WORKSPACE_ISSUE_LIMIT.toLocaleString("en-US")} issues`);
    }
    const states = await tx.states.listStates(actor.organizationId, boardId);
    const ids: string[] = [];
    for (const fields of issues) {
      if (fields.assigneeMemberId !== null && !await tx.issues.isAssignable(actor.organizationId, fields.assigneeMemberId, BOARD_ROLE_POLICY)) {
        throw new BoardError("BOARD_ASSIGNEE_INELIGIBLE");
      }
      const state = chooseState(states, { stateId: fields.stateId, state: fields.state });
      const id = crypto.randomUUID();
      const rank = await this.placeRank(tx, actor.organizationId, boardId, null, null);
      await tx.issues.insertIssueAt({
        organizationId: actor.organizationId, boardId, id, title: fields.title, description: fields.description,
        state: state.category, stateId: state.id, priority: fields.priority, assigneeMemberId: fields.assigneeMemberId, dueDate: fields.dueDate,
      }, rank);
      await tx.issues.insertActivity(actor.organizationId, boardId, id, actor.userId, "created", [], work);
      await tx.issues.markWork(actor.organizationId, boardId, id, actor.userId, work);
      ids.push(id);
    }
    return ids;
  }

  /** Validates new-issue fields the way Create issue does. */
  validateNewIssue(input: CreateIssueInput): NewIssueFields {
    const stateId = input.stateId === undefined ? undefined : validStateId(input.stateId);
    return {
      title: validTitle(input.title),
      description: input.description === undefined ? "" : validDescription(input.description),
      // Neither named: Todo, as before states (the receipt's input stays the same).
      state: input.state === undefined ? (stateId === undefined ? "todo" as BoardStateCode : null) : validState(input.state),
      ...(stateId === undefined ? {} : { stateId }),
      priority: input.priority === undefined ? 0 as BoardPriority : validPriority(input.priority),
      assigneeMemberId: input.assigneeMemberId === undefined ? null : validAssignee(input.assigneeMemberId),
      dueDate: input.dueDate === undefined ? null : validDueDate(input.dueDate),
    };
  }

  async createIssue(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, input: CreateIssueInput): Promise<IssueMutationResult> {
    const { actor } = await this.writer(ctx, boardId);
    const fields = this.validateNewIssue(input);
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "issue.create", requestKey, { boardId, ...fields }, this.now, async (tx) => {
      await this.lockBoard(tx, ctx, boardId);
      const [id] = await this.insertIssuesLocked(tx, actor, boardId, [fields], work);
      await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardIssueCreate, id, { boardId });
      return { status: 201, ids: { boardId, issueId: id }, value: id };
    }, { lockOrganization: true });
    return this.finish(ctx, boardId, outcome);
  }

  async patchIssue(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, issueId: string, input: PatchIssueInput): Promise<IssueMutationResult> {
    const { actor } = await this.writer(ctx, boardId);
    const names = Object.keys(input.set) as IssueFieldName[];
    if (names.length === 0) invalid("Nothing to change");
    const unknown = [...names, ...Object.keys(input.expected)].filter((name) => !(name in FIELD_REVISION));
    if (unknown.length > 0) invalid(`Unknown field: ${unknown[0]}`);
    const patch: BoardIssuePatch = {};
    const expected = new Map<IssueFieldName, bigint>();
    for (const name of names) {
      if (input.expected[name] === undefined) invalid(`Missing expected revision for ${name}`);
      expected.set(name, validRevision(input.expected[name]));
      const value = input.set[name];
      if (name === "title") patch.title = validTitle(value);
      if (name === "description") patch.description = validDescription(value);
      if (name === "state") patch.state = validState(value);
      if (name === "stateId") patch.stateId = validStateId(value);
      if (name === "priority") patch.priority = validPriority(value);
      if (name === "assigneeMemberId") patch.assigneeMemberId = validAssignee(value);
      if (name === "dueDate") patch.dueDate = validDueDate(value);
    }
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "issue.update", requestKey, { boardId, issueId, patch, expected: input.expected }, this.now, async (tx) => {
      await this.lockBoard(tx, ctx, boardId);
      const issue = await this.lockIssue(tx, actor.organizationId, boardId, issueId);
      const conflicts = names.filter((name) => issue.revisions[FIELD_REVISION[name]] !== expected.get(name));
      if (conflicts.length > 0) {
        throw new BoardError("BOARD_FIELD_CONFLICT", undefined, {
          fields: Object.fromEntries(conflicts.map((name) => [name, {
            value: currentValue(issue, name), revision: issue.revisions[FIELD_REVISION[name]].toString(),
          }])),
        });
      }
      if (patch.assigneeMemberId != null && !await tx.issues.isAssignable(actor.organizationId, patch.assigneeMemberId, BOARD_ROLE_POLICY)) {
        throw new BoardError("BOARD_ASSIGNEE_INELIGIBLE");
      }
      // Unchanged values keep their revisions, so a no-op never invalidates
      // someone else's draft. A state named by ID or category resolves to
      // one of the board's states, and changes only when that state differs.
      const changed: BoardIssuePatch = {};
      for (const name of names) {
        if (name === "state" || name === "stateId") continue;
        const value = (patch as Record<string, unknown>)[name];
        if (value !== currentValue(issue, name)) (changed as Record<string, unknown>)[name] = value;
      }
      if (patch.state !== undefined || patch.stateId !== undefined) {
        const target = chooseState(await tx.states.listStates(actor.organizationId, boardId), { stateId: patch.stateId, state: patch.state }, issue);
        if (target.id !== issue.stateId) { changed.state = target.category; changed.stateId = target.id; }
      }
      const changedNames = [...new Set(names.filter((name) => (changed as Record<string, unknown>)[name] !== undefined).map((name) => ACTIVITY_FIELD[name]))];
      if (changedNames.length > 0) {
        await tx.issues.patchIssue(actor.organizationId, boardId, issueId, changed);
        await tx.issues.insertActivity(actor.organizationId, boardId, issueId, actor.userId, "fields_updated", changedNames, work);
        await tx.issues.markWork(actor.organizationId, boardId, issueId, actor.userId, work);
        await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardIssueUpdate, issueId, { boardId, fields: changedNames });
      }
      return { status: 200, ids: { boardId, issueId }, value: issueId };
    });
    return this.finish(ctx, boardId, outcome);
  }

  async moveIssue(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, issueId: string, input: MoveIssueInput): Promise<IssueMutationResult> {
    const { actor } = await this.writer(ctx, boardId);
    if (input.state === undefined && input.stateId === undefined) invalid("A move names a state or a stateId");
    const choice: BoardStateChoice = {
      state: input.state === undefined ? null : validState(input.state),
      stateId: input.stateId === undefined ? undefined : validStateId(input.stateId),
    };
    const expectedState = validRevision(input.expectedStateRev);
    const expectedOrder = validRevision(input.expectedOrderRev);
    if (input.beforeIssueId === issueId) throw new BoardError("BOARD_ANCHOR_CHANGED");
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "issue.move", requestKey, { boardId, issueId, ...input }, this.now, async (tx) => {
      await this.lockBoard(tx, ctx, boardId);
      const issue = await this.lockIssue(tx, actor.organizationId, boardId, issueId);
      if (issue.revisions.state !== expectedState || issue.revisions.order !== expectedOrder) {
        throw new BoardError("BOARD_FIELD_CONFLICT", undefined, { fields: {
          state: { value: issue.state, revision: issue.revisions.state.toString() },
          order: { value: null, revision: issue.revisions.order.toString() },
        } });
      }
      const target = chooseState(await tx.states.listStates(actor.organizationId, boardId), choice, issue);
      let anchor: { id: string; rank: bigint } | null = null;
      if (input.beforeIssueId !== null) {
        const found = await tx.issues.lockIssue(actor.organizationId, boardId, input.beforeIssueId);
        if (!found || found.archivedAt !== null || found.stateId !== target.id) throw new BoardError("BOARD_ANCHOR_CHANGED");
        anchor = { id: found.id, rank: found.rank };
      }
      const rank = await this.placeRank(tx, actor.organizationId, boardId, anchor, issueId);
      // Another state of the same category is a state change too.
      const stateChanged = target.id !== issue.stateId;
      await tx.issues.moveIssue(actor.organizationId, boardId, issueId, target.category, target.id, rank, stateChanged);
      await tx.issues.insertActivity(actor.organizationId, boardId, issueId, actor.userId, "moved", stateChanged ? ["state", "order"] : ["order"], work);
      await tx.issues.markWork(actor.organizationId, boardId, issueId, actor.userId, work);
      await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardIssueMove, issueId, { boardId, stateChanged });
      return { status: 200, ids: { boardId, issueId }, value: issueId };
    });
    return this.finish(ctx, boardId, outcome);
  }

  /** Idempotent for the same desired state. Archive stays available while
   *  billing is blocked; restore needs billing (enforced by the route). */
  async setIssueArchived(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, issueId: string, archived: boolean, expectedArchiveRev: string): Promise<IssueMutationResult> {
    const { actor } = await this.writer(ctx, boardId);
    const expected = validRevision(expectedArchiveRev);
    const operation = archived ? "issue.archive" : "issue.restore";
    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, operation, requestKey, { boardId, issueId, expected: expectedArchiveRev }, this.now, async (tx) => {
      await this.lockBoard(tx, ctx, boardId);
      const issue = await tx.issues.lockIssue(actor.organizationId, boardId, issueId);
      if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
      if ((issue.archivedAt !== null) === archived) return { status: 200, ids: { boardId, issueId }, value: issueId };
      if (issue.revisions.archive !== expected) {
        throw new BoardError("BOARD_FIELD_CONFLICT", undefined, { fields: { archive: { value: issue.archivedAt?.toISOString() ?? null, revision: issue.revisions.archive.toString() } } });
      }
      await tx.issues.setIssueArchived(actor.organizationId, boardId, issueId, archived);
      await tx.issues.insertActivity(actor.organizationId, boardId, issueId, actor.userId, archived ? "archived" : "restored", [], work);
      await tx.issues.markWork(actor.organizationId, boardId, issueId, actor.userId, work);
      await this.audit(tx, ctx, request, archived ? AUDIT_ACTIONS.BoardIssueArchive : AUDIT_ACTIONS.BoardIssueRestore, issueId, { boardId });
      return { status: 200, ids: { boardId, issueId }, value: issueId };
    });
    return this.finish(ctx, boardId, outcome);
  }
}
