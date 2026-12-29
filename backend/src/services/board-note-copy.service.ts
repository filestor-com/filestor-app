// Copy into Board, preview (docs/design/board-legacy-notes.md § Copy contract,
// L1a). Reads the note through the member's file access outside any database
// transaction, within 1 MiB and 10 seconds, and returns its digest, parsed
// columns and cards, mapping suggestions, audience and a loss report that
// accounts for every line a copy cannot carry. It writes nothing and never
// changes the source.
import type { BoardPersistence } from "./board-persistence";
import type { BoardWriteOptions } from "./board-store-ports";
import { createHash } from "crypto";
import { BOARD_STATE_CODES, type BoardStateCode } from "@filestor/shared/boards";
import {
  noteCopyDescription,
  type NoteCopyRequest,
  type NoteCopyResult,
  NOTE_COPY_MAX_BYTES,
  NOTE_COPY_MAX_CARDS,
  parseNoteForCopy,
  proposedCardTitle,
  suggestColumnMapping,
  type ParsedNoteCopy,
  type NoteCopyPreviewRequest,
  type NoteLossItem,
} from "@filestor/shared/board-note-copy";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { liveBoardTier, type BoardAccessService } from "./board-access.service";
import type { BoardIssueWriteService, NewIssueFields } from "./board-issue-write.service";
import { BoardError } from "./board-errors";
import type { BoardNoteSource } from "./board-note-copy-ports";
import type { BoardAuditRequest, BoardRecord, BoardUnitOfWork, WorkAttribution } from "./board-ports";
import { canonical, peekIdempotent, runIdempotent } from "./board-receipts";
import type { RequestContext } from "./request-context";

export const NOTE_COPY_READ_DEADLINE_MS = 10_000;

/** The preview as a domain result; `routes/presenters` shapes the DTO. */
export interface NoteCopyPreviewResult {
  source: { rootId: string; path: string; digest: string; byteSize: number; title: string | null };
  target: BoardRecord | null;
  canCreateBoard: boolean;
  audience: { sourceReadMode: "open" | "restricted"; coveringGroupIds: string[] };
  parsed: ParsedNoteCopy;
  /** Per column, the suggested state for unchecked and checked cards. */
  suggestions: Array<{ unchecked: BoardStateCode; checked: BoardStateCode }>;
  /** Per card, the proposed title and whether it exceeds the limit. */
  titles: Array<{ title: string; tooLong: boolean }>;
  lossReportDigest: string;
}

/** The copied issue IDs from a receipt, in copy order. */
function receiptIssueIds(ids: Record<string, string>): string[] {
  return Object.entries(ids)
    .filter(([key]) => /^issue\d+$/.test(key))
    .sort(([a], [b]) => Number(a.slice(5)) - Number(b.slice(5)))
    .map(([, id]) => id);
}

/** The digest the copy command checks the reviewed loss report against. */
export function lossReportDigest(loss: readonly NoteLossItem[]): string {
  return createHash("sha256").update(JSON.stringify(canonical(loss))).digest("hex");
}

/** Copied issue text (titles and descriptions) per request, at most. */
export const NOTE_COPY_MAX_TEXT_BYTES = 2 * 1024 * 1024;

export interface NoteCopyOutcome extends NoteCopyResult {
  replayed: boolean;
}

export class BoardNoteCopyService {
  constructor(
    private readonly access: BoardAccessService,
    private readonly source: BoardNoteSource,
    private readonly persistence: BoardPersistence,
    private readonly issueWrites: BoardIssueWriteService,
    private readonly deadlineMs = NOTE_COPY_READ_DEADLINE_MS,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The board's unit of work for its storage mode (S1k-3a); an unknown
   *  board is not found. */
  private async boardUow(organizationId: string, boardId: string, options?: BoardWriteOptions): Promise<BoardUnitOfWork> {
    const uow = await this.persistence.forBoard(organizationId, boardId, options);
    if (!uow) throw new BoardError("BOARD_NOT_FOUND");
    return uow;
  }

  /** Reads the note within the limits and deadline, outside any transaction. */
  private async readNote(ctx: RequestContext, rootId: string, path: string) {
    const read = await this.source.read(ctx, rootId, path, NOTE_COPY_MAX_BYTES, AbortSignal.timeout(this.deadlineMs));
    if (read.kind === "not_found") throw new BoardError("BOARD_SOURCE_NOT_FOUND");
    if (read.kind === "too_large") throw new BoardError("BOARD_SOURCE_LIMIT");
    if (read.kind === "unavailable") throw new BoardError("BOARD_SOURCE_UNAVAILABLE");
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes);
    } catch {
      throw new BoardError("BOARD_SOURCE_NOT_BOARD");
    }
    const parsed = parseNoteForCopy(text);
    if (!parsed.isBoard) throw new BoardError("BOARD_SOURCE_NOT_BOARD");
    if (parsed.cards.length > NOTE_COPY_MAX_CARDS) throw new BoardError("BOARD_SOURCE_LIMIT");
    return { read, parsed, digest: createHash("sha256").update(read.bytes).digest("hex") };
  }

  async preview(ctx: RequestContext, input: NoteCopyPreviewRequest): Promise<NoteCopyPreviewResult> {
    const actor = this.access.actor(ctx);
    // A copy needs a writable target: viewers have none.
    if (actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    let target: BoardRecord | null = null;
    if (input.targetBoardId) {
      const readable = await this.access.readableBoard(ctx, input.targetBoardId);
      if (!readable.capabilities.write) throw new BoardError(readable.board.archivedAt ? "BOARD_ARCHIVED" : "BOARD_FORBIDDEN");
      target = readable.board;
    }

    const { read, parsed, digest } = await this.readNote(ctx, input.sourceRootId, input.sourcePath);

    return {
      source: { rootId: read.rootId, path: read.path, digest, byteSize: read.bytes.byteLength, title: parsed.title },
      target,
      canCreateBoard: actor.tier === "manager",
      audience: { sourceReadMode: read.readMode, coveringGroupIds: read.coveringGroupIds },
      parsed,
      // Mapping decisions stay here; the presenter only projects them.
      suggestions: parsed.columns.map((column) => suggestColumnMapping(column.title)),
      titles: parsed.cards.map((card) => proposedCardTitle(card)),
      lossReportDigest: lossReportDigest(parsed.loss),
    };
  }

  /**
   * Copy into Board (L1b): the reviewed preview is checked against a fresh
   * read of the note (no database lock across that read), then every
   * selected card becomes an issue in one receipt transaction with the same
   * counters, ranks, limits, activity and billing as Create issue. A changed
   * note or loss report is 409 BOARD_SOURCE_CHANGED; a card over a limit
   * refuses the whole copy. A lost-response retry with the same key replays
   * its receipt even if the note changed since; a new key copies again.
   */
  async copy(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, requestKey: string, boardId: string, input: NoteCopyRequest): Promise<NoteCopyOutcome> {
    const readable = await this.access.readableBoard(ctx, boardId);
    if (readable.actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    if (readable.board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
    const mappings = new Map<number, { unchecked: BoardStateCode; checked: BoardStateCode }>();
    for (const mapping of input.mappings) {
      if (mappings.has(mapping.column) || !BOARD_STATE_CODES.includes(mapping.unchecked) || !BOARD_STATE_CODES.includes(mapping.checked)) {
        throw new BoardError("BOARD_INVALID_INPUT");
      }
      mappings.set(mapping.column, { unchecked: mapping.unchecked, checked: mapping.checked });
    }
    const indexes = new Set(input.cards.map((card) => card.index));
    if (input.cards.length === 0 || indexes.size !== input.cards.length) throw new BoardError("BOARD_INVALID_INPUT");
    const payload = {
      boardId, rootId: input.sourceRootId, path: input.sourcePath, digest: input.sourceDigest,
      mappings: [...mappings.entries()].sort(([a], [b]) => a - b), cards: [...input.cards].sort((a, b) => a.index - b.index),
      lossReportDigest: input.lossReportDigest,
    };

    const earlier = await peekIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "board.note_copy", requestKey, payload);
    if (earlier) {
      const issueIds = receiptIssueIds(earlier.ids);
      const current = await this.readNote(ctx, input.sourceRootId, input.sourcePath).catch(() => null);
      const same = current && current.digest === input.sourceDigest;
      return { replayed: true, issueIds, sourceDigest: input.sourceDigest, copiedCount: issueIds.length, lossReport: same ? current.parsed.loss : null };
    }

    const { read, parsed, digest } = await this.readNote(ctx, input.sourceRootId, input.sourcePath);
    // The locator must be the canonical one the preview returned.
    if (read.rootId !== input.sourceRootId || read.path !== input.sourcePath) throw new BoardError("BOARD_SOURCE_NOT_FOUND");
    if (digest !== input.sourceDigest || lossReportDigest(parsed.loss) !== input.lossReportDigest) throw new BoardError("BOARD_SOURCE_CHANGED");

    let textBytes = 0;
    const issues: NewIssueFields[] = payload.cards.map((selection) => {
      const card = parsed.cards[selection.index];
      if (!card) throw new BoardError("BOARD_INVALID_INPUT");
      const mapping = mappings.get(card.column);
      if (!mapping) throw new BoardError("BOARD_INVALID_INPUT");
      const description = noteCopyDescription(card, parsed.columns[card.column].title, read.path);
      textBytes += Buffer.byteLength(selection.title) + Buffer.byteLength(description);
      // Same validation as Create issue: an empty or overlong title refuses
      // the whole copy rather than being shortened.
      return this.issueWrites.validateNewIssue({ title: selection.title, description, state: card.done ? mapping.checked : mapping.unchecked });
    });
    if (textBytes > NOTE_COPY_MAX_TEXT_BYTES) throw new BoardError("BOARD_SOURCE_LIMIT");

    const outcome = await runIdempotent(await this.boardUow(ctx.organizationId, boardId), ctx, "board.note_copy", requestKey, payload, this.now, async (tx) => {
      const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      // Live authority under the lock: a demotion committed during the
      // source read or the lock wait refuses the copy.
      if ((await liveBoardTier(tx.receipts, ctx)) === "viewer") throw new BoardError("BOARD_FORBIDDEN");
      if (board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
      const ids = await this.issueWrites.insertIssuesLocked(tx, { organizationId: ctx.organizationId, userId: ctx.user.id }, boardId, issues, work);
      // One content-free event for the copy: no titles, text or path.
      await tx.audit.insert({
        id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id,
        actorRole: ctx.member.role, action: AUDIT_ACTIONS.BoardNoteCopy, targetType: "board", targetId: boardId,
        metadata: principalAuditMetadata(ctx, { copiedCount: ids.length, lostCount: parsed.loss.length, sourceRootId: read.rootId }), ipAddress: request.ipAddress, userAgent: request.userAgent,
      });
      return { status: 201, ids: Object.fromEntries(ids.map((id, index) => [`issue${index}`, id])), value: ids };
    }, { lockOrganization: true });
    const issueIds = outcome.replayed ? receiptIssueIds(outcome.result.ids) : outcome.value;
    return { replayed: outcome.replayed, issueIds, sourceDigest: digest, copiedCount: issueIds.length, lossReport: parsed.loss };
  }
}
