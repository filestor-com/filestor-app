// Board directory reads (M1b) and board mutations (M1c-1): create, settings
// and access, archive and restore. Docs: docs/design/board-m1-domain.md.
import { BOARD_KEY_PATTERN, BOARD_NAME_MAX, BOARD_PAGE_DEFAULT, BOARD_PAGE_MAX, BOARD_READ_MODES, type BoardReadMode } from "@filestor/shared/boards";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { liveBoardTier, type BoardAccessService, type ReadableBoard } from "./board-access.service";
import { decodeCursor, encodeCursor, filterDigest } from "./board-cursor";

import { BoardError } from "./board-errors";
import type { BoardAuditRequest, BoardCatalogTransaction, BoardCatalogUnitOfWork, BoardReadRepository, BoardRecord, BoardRootFiles, BoardSettingsChange } from "./board-ports";
import { hasPermission } from "../permissions";
import { BOARD_DELETE_KIND, BOARD_DELETE_VERSION, boardDeleteJob } from "./board-delete.consumer";
import { peekIdempotent, runIdempotent, type IdempotentOutcome } from "./board-receipts";
import type { RequestContext } from "./request-context";

export interface BoardListInput {
  limit?: number;
  cursor?: string;
  archived?: boolean;
}

export interface BoardListResult {
  items: ReadableBoard[];
  nextCursor: string | null;
}

export interface BoardDetail extends ReadableBoard {
  /** Present only for managers. */
  groupIds: string[] | null;
}

export function pageSize(limit: number | undefined): number {
  const size = limit ?? BOARD_PAGE_DEFAULT;
  if (!Number.isInteger(size) || size < 1 || size > BOARD_PAGE_MAX) throw new BoardError("BOARD_INVALID_QUERY", `limit must be 1–${BOARD_PAGE_MAX}`);
  return size;
}

export interface CreateBoardInput {
  key: string;
  name: string;
  readMode: BoardReadMode;
  groupIds: readonly string[];
  /** The root that stores the board's data (S1k-6b; required since S1l-2). */
  rootId: string;
}

/** Roots that can hold a board's database: `r2` until S1-G1 passes on AWS
 *  S3 (design section 8); agent roots never can. */
export function supportsWorkspaceDatabase(provider: string): boolean {
  return provider === "r2";
}

export interface UpdateBoardInput {
  name?: string;
  readMode?: BoardReadMode;
  groupIds?: readonly string[];
  expectedSettingsRev: string;
}

export interface BoardMutationResult {
  detail: BoardDetail;
  status: number;
  replayed: boolean;
}

/** Board deletion's answer: the board is gone, so only its ID remains. */
export interface BoardDeleteResult {
  id: string;
  status: number;
  replayed: boolean;
}

/** 100 boards per workspace, counted under the workspace row lock. */
export const BOARD_LIMIT_PER_WORKSPACE = 100;
const MAX_GRANTS = 100;

function validName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > BOARD_NAME_MAX) throw new BoardError("BOARD_INVALID_INPUT", `Board name must be 1–${BOARD_NAME_MAX} characters`);
  return trimmed;
}

function validGroupIds(ids: readonly string[]): string[] {
  if (ids.length > MAX_GRANTS || ids.some((id) => typeof id !== "string" || id.length === 0 || id.length > 128)) {
    throw new BoardError("BOARD_INVALID_INPUT", "Invalid group grants");
  }
  return [...new Set(ids)].sort();
}

function validReadMode(mode: string): BoardReadMode {
  if (!(BOARD_READ_MODES as readonly string[]).includes(mode)) throw new BoardError("BOARD_INVALID_INPUT", "Unknown read mode");
  return mode as BoardReadMode;
}

function parseRevision(value: string): bigint {
  if (!/^[1-9]\d{0,18}$/.test(value)) throw new BoardError("BOARD_INVALID_INPUT", "Invalid expected revision");
  return BigInt(value);
}

export class BoardService {
  constructor(
    private readonly reads: BoardReadRepository,
    private readonly access: BoardAccessService,
    private readonly uow: BoardCatalogUnitOfWork,
    /** Fail-closed billing verdict: true when ordinary writes are blocked,
     *  including unknown or missing billing state. */
    private readonly writesBlocked: (organizationId: string) => Promise<boolean>,
    private readonly now: () => Date = () => new Date(),
    /** S1k-6b: roots and board files, for a board created in a root. */
    private readonly rootFiles: BoardRootFiles | null = null,
    /** Board deletion: the J1 consumer check (docs/design/board-jobs-runtime.md). */
    private readonly jobs: { requireConsumer(kind: string, payloadVersion: number): Promise<void> } | null = null,
  ) {}

  /** A content-free audit row written in the mutation's transaction. */
  private async audit(tx: BoardCatalogTransaction, ctx: RequestContext, request: BoardAuditRequest, action: string, targetId: string, metadata: Record<string, unknown>) {
    await tx.audit.insert({
      id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id,
      actorRole: ctx.member.role, action, targetType: "board", targetId, metadata: principalAuditMetadata(ctx, metadata),
      ipAddress: request.ipAddress, userAgent: request.userAgent,
    });
  }

  private manager(ctx: RequestContext) {
    const actor = this.access.actor(ctx);
    if (actor.tier !== "manager") throw new BoardError("BOARD_FORBIDDEN");
    return actor;
  }

  /** The board as a manager now sees it, for a fresh result or a replay. */
  private async current(ctx: RequestContext, boardId: string, status: number, replayed: boolean): Promise<BoardMutationResult> {
    return { detail: await this.getBoard(ctx, boardId), status, replayed };
  }

  private async finish(ctx: RequestContext, outcome: IdempotentOutcome<string>): Promise<BoardMutationResult> {
    if (outcome.replayed) {
      const boardId = outcome.result.ids.boardId;
      if (!boardId) throw new BoardError("BOARD_NOT_FOUND");
      return this.current(ctx, boardId, outcome.result.status, true);
    }
    return this.current(ctx, outcome.value, outcome.status, false);
  }

  async createBoard(ctx: RequestContext, request: BoardAuditRequest, requestKey: string, input: CreateBoardInput): Promise<BoardMutationResult> {
    const actor = this.manager(ctx);
    if (!BOARD_KEY_PATTERN.test(input.key)) throw new BoardError("BOARD_INVALID_INPUT", "Board key must be 2–10 capital letters or digits, starting with a letter");
    const name = validName(input.name);
    const readMode = validReadMode(input.readMode);
    const groupIds = validGroupIds(input.groupIds);
    const rootId = input.rootId;
    // Every board lives in a root (S1l-2), and choosing one is root management.
    if (!hasPermission(ctx.member.role, { roots: ["manage"] })) throw new BoardError("BOARD_FORBIDDEN");
    const id = crypto.randomUUID();
    const fingerprint = { key: input.key, name, readMode, groupIds, rootId };
    const outcome = await runIdempotent(this.uow, ctx, "board.create", requestKey, fingerprint, this.now, async (tx) => {
      // Live manager authority under the organization lock.
      if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      if (await tx.boards.countBoards(actor.organizationId) >= BOARD_LIMIT_PER_WORKSPACE) {
        throw new BoardError("BOARD_LIMIT", `This workspace has reached its limit of ${BOARD_LIMIT_PER_WORKSPACE.toLocaleString("en-US")} boards`);
      }
      if (await tx.boards.keyExists(actor.organizationId, input.key)) throw new BoardError("BOARD_KEY_TAKEN");
      if (await tx.boards.countGroups(actor.organizationId, groupIds) !== groupIds.length) {
        throw new BoardError("BOARD_INVALID_INPUT", "Unknown group");
      }
      await this.createFile(tx, actor.organizationId, rootId, id);
      await tx.boards.createBoard({ organizationId: actor.organizationId, id, key: input.key, name, readMode, groupIds, rootId });
      await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardCreate, id, { readMode, grants: groupIds.length, storage: "bucket" });
      return { status: 201, ids: { boardId: id }, value: id };
    }, { lockOrganization: true });
    return this.finish(ctx, outcome);
  }

  /**
   * S1k-6b: a bucket board's database is written in its root before the
   * catalog row is inserted, inside the idempotent create (under the
   * workspace lock). A refused or failed create leaves no catalog row, and
   * a replay never writes a second file; a crash after the upload leaves an
   * empty file under an ID nothing uses.
   */
  private async createFile(tx: BoardCatalogTransaction, organizationId: string, rootId: string, boardId: string): Promise<void> {
    if (!this.rootFiles) throw new BoardError("BOARD_INVALID_INPUT", "Boards can't be stored in a root here");
    // Through the create's own transaction (Codex review on #693): a pooled
    // read here, under the workspace lock, could wait forever for a
    // connection held by creates queued on that lock.
    const root = await tx.boards.lockRoot(organizationId, rootId);
    if (!root) throw new BoardError("BOARD_INVALID_INPUT", "Unknown root");
    if (!supportsWorkspaceDatabase(root.provider)) throw new BoardError("BOARD_INVALID_INPUT", "This root can't store boards");
    if (!await this.rootFiles.create({ root, boardId })) throw new Error("A new board's file already exists");
  }

  async updateBoard(ctx: RequestContext, request: BoardAuditRequest, requestKey: string, boardId: string, input: UpdateBoardInput): Promise<BoardMutationResult> {
    const actor = this.manager(ctx);
    const change: BoardSettingsChange = {
      ...(input.name === undefined ? {} : { name: validName(input.name) }),
      ...(input.readMode === undefined ? {} : { readMode: validReadMode(input.readMode) }),
      ...(input.groupIds === undefined ? {} : { groupIds: validGroupIds(input.groupIds) }),
    };
    if (Object.keys(change).length === 0) throw new BoardError("BOARD_INVALID_INPUT", "Nothing to change");
    const expected = parseRevision(input.expectedSettingsRev);
    // Billing blocks every settings change except one that only narrows access.
    const billingBlocked = await this.writesBlocked(actor.organizationId);
    const outcome = await runIdempotent(this.uow, ctx, "board.update", requestKey, { boardId, change, expected: input.expectedSettingsRev }, this.now, async (tx) => {
      const board = await tx.boards.lockBoard(actor.organizationId, boardId);
      // Live manager authority under the board lock.
      if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      if (board.settingsRev !== expected) {
        throw new BoardError("BOARD_SETTINGS_CONFLICT", undefined, { settingsRev: board.settingsRev.toString() });
      }
      if (board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
      const currentGroups = await tx.boards.listGroupIds(actor.organizationId, boardId);
      const renames = change.name !== undefined && change.name !== board.name;
      const opens = change.readMode === "open" && board.readMode === "restricted";
      const adds = change.groupIds !== undefined && change.groupIds.some((g) => !currentGroups.includes(g));
      if (billingBlocked && (renames || opens || adds)) throw new BoardError("BOARD_BILLING_BLOCKED");
      if (change.groupIds !== undefined && await tx.boards.countGroups(actor.organizationId, change.groupIds) !== change.groupIds.length) {
        throw new BoardError("BOARD_INVALID_INPUT", "Unknown group");
      }
      const removes = change.groupIds !== undefined && currentGroups.some((g) => !change.groupIds!.includes(g));
      const accessChanged = opens || adds || removes || (change.readMode !== undefined && change.readMode !== board.readMode);
      await tx.boards.updateBoardSettings(actor.organizationId, boardId, change);
      if (accessChanged) {
        await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardAccessUpdate, boardId, { readMode: change.readMode ?? null, grants: change.groupIds?.length ?? null });
      }
      return { status: 200, ids: { boardId }, value: boardId };
    });
    return this.finish(ctx, outcome);
  }

  /** Archive and restore are idempotent for the same desired state; restore
   *  requires write-enabled billing (enforced by the route's billing check). */
  async setBoardArchived(ctx: RequestContext, request: BoardAuditRequest, requestKey: string, boardId: string, archived: boolean, expectedSettingsRev: string): Promise<BoardMutationResult> {
    const actor = this.manager(ctx);
    const expected = parseRevision(expectedSettingsRev);
    const operation = archived ? "board.archive" : "board.restore";
    const outcome = await runIdempotent(this.uow, ctx, operation, requestKey, { boardId, expected: expectedSettingsRev }, this.now, async (tx) => {
      const board = await tx.boards.lockBoard(actor.organizationId, boardId);
      // Live manager authority under the board lock.
      if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      if ((board.archivedAt !== null) === archived) return { status: 200, ids: { boardId }, value: boardId };
      if (board.settingsRev !== expected) {
        throw new BoardError("BOARD_SETTINGS_CONFLICT", undefined, { settingsRev: board.settingsRev.toString() });
      }
      await tx.boards.setBoardArchived(actor.organizationId, boardId, archived);
      await this.audit(tx, ctx, request, archived ? AUDIT_ACTIONS.BoardArchive : AUDIT_ACTIONS.BoardRestore, boardId, {});
      return { status: 200, ids: { boardId }, value: boardId };
    });
    return this.finish(ctx, outcome);
  }

  /**
   * Board deletion (docs/design/board-deletion.md): an archived board is
   * marked deleting (from then on gone for every reader and writer) and its
   * delete job enqueued, in one transaction. Billing-exempt; session only.
   */
  async deleteBoard(ctx: RequestContext, request: BoardAuditRequest, requestKey: string, boardId: string, expectedSettingsRev: string): Promise<BoardDeleteResult> {
    const actor = this.manager(ctx);
    const expected = parseRevision(expectedSettingsRev);
    const payload = { boardId, expected: expectedSettingsRev };
    // A completed request replays even while jobs are down (Codex review on #694).
    const earlier = await peekIdempotent(this.uow, ctx, "board.delete", requestKey, payload);
    if (earlier) return { id: earlier.ids.boardId ?? boardId, status: earlier.status, replayed: true };
    // A new deletion needs a live delete consumer: without one the board
    // would stay hidden, its key and root held, with nothing to remove it.
    if (!this.jobs) throw new BoardError("BOARD_JOBS_UNAVAILABLE");
    await this.jobs.requireConsumer(BOARD_DELETE_KIND, BOARD_DELETE_VERSION);
    const outcome = await runIdempotent(this.uow, ctx, "board.delete", requestKey, payload, this.now, async (tx) => {
      const board = await tx.boards.lockBoard(actor.organizationId, boardId);
      // Live manager authority under the board lock.
      if ((await liveBoardTier(tx.receipts, ctx)) !== "manager") throw new BoardError("BOARD_FORBIDDEN");
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      if (board.settingsRev !== expected) {
        throw new BoardError("BOARD_SETTINGS_CONFLICT", undefined, { settingsRev: board.settingsRev.toString() });
      }
      if (board.archivedAt === null) throw new BoardError("BOARD_NOT_ARCHIVED");
      await tx.boards.markDeleting(actor.organizationId, boardId);
      await tx.jobs.enqueue(boardDeleteJob(actor.organizationId, boardId));
      await this.audit(tx, ctx, request, AUDIT_ACTIONS.BoardDelete, boardId, {});
      return { status: 202, ids: { boardId }, value: boardId };
    });
    return outcome.replayed
      ? { id: outcome.result.ids.boardId ?? boardId, status: outcome.result.status, replayed: true }
      : { id: outcome.value, status: outcome.status, replayed: false };
  }

  async listBoards(ctx: RequestContext, input: BoardListInput): Promise<BoardListResult> {
    const actor = this.access.actor(ctx);
    const size = pageSize(input.limit);
    const includeArchived = input.archived === true;
    const digest = filterDigest({ list: "boards", includeArchived });
    const after = decodeCursor(input.cursor, digest, 1);
    if (after && !BOARD_KEY_PATTERN.test(after[0]!)) throw new BoardError("BOARD_INVALID_CURSOR");
    const rows = await this.reads.listBoards({
      organizationId: actor.organizationId, scope: actor.scope, includeArchived, afterKey: after?.[0] ?? null, limit: size + 1,
    });
    const page = rows.slice(0, size);
    const last: BoardRecord | undefined = page[page.length - 1];
    return {
      items: page.map((board) => ({ board, actor, capabilities: this.access.capabilities(actor, board) })),
      nextCursor: rows.length > size && last ? encodeCursor([last.key], digest) : null,
    };
  }

  async getBoard(ctx: RequestContext, boardId: string): Promise<BoardDetail> {
    const readable = await this.access.readableBoard(ctx, boardId);
    const groupIds = readable.actor.tier === "manager"
      ? await this.reads.listGroupIds(readable.actor.organizationId, boardId)
      : null;
    return { ...readable, groupIds };
  }
}
