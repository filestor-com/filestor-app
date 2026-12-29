import { TICKET_DELTA_LIMIT, type TicketLinkDelta } from "@filestor/shared/issues";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { liveBoardTier, type BoardAccessService } from "./board-access.service";
import { BoardError } from "./board-errors";
import type { BoardPersistence } from "./board-persistence";
import type { BoardAuditRequest, BoardTransaction, WorkAttribution } from "./board-ports";
import { runIdempotent } from "./board-receipts";
import type { IssueTombstones } from "./board-ticket-ports";
import type { RequestContext } from "./request-context";
import { referenceKey, type TicketTargetService } from "./ticket-target.service";

export class BoardTicketWriteService {
  constructor(private readonly access: BoardAccessService, private readonly persistence: BoardPersistence,
    private readonly targets: TicketTargetService, private readonly deleted: IssueTombstones,
    private readonly now: () => Date = () => new Date()) {}

  async change(ctx: RequestContext, request: BoardAuditRequest, work: WorkAttribution, key: string,
    boardId: string, issueId: string, delta: TicketLinkDelta) {
    const { organizationId } = ctx;
    const source = await this.access.readableBoard(ctx, boardId);
    if (source.actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    if (source.board.archivedAt) throw new BoardError("BOARD_ARCHIVED");
    const refs = [...delta.add, ...delta.remove];
    if (!/^[1-9]\d{0,18}$/.test(delta.expectedRev) || delta.add.length > TICKET_DELTA_LIMIT ||
        delta.remove.length > TICKET_DELTA_LIMIT || new Set(refs.map(referenceKey)).size !== refs.length) {
      throw new BoardError("BOARD_INVALID_INPUT");
    }
    const uow = await this.persistence.forBoard(organizationId, boardId);
    if (!uow) throw new BoardError("BOARD_NOT_FOUND");
    const authorize = async (tx: BoardTransaction) => {
      const board = await tx.boards.lockBoard(organizationId, boardId);
      if (!board) throw new BoardError("BOARD_NOT_FOUND");
      if (await liveBoardTier(tx.receipts, ctx) === "viewer") throw new BoardError("BOARD_FORBIDDEN");
      if (board.archivedAt) throw new BoardError("BOARD_ARCHIVED");
      const issue = await tx.issues.lockIssue(organizationId, boardId, issueId);
      if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
      if (issue.archivedAt) throw new BoardError("BOARD_ISSUE_ARCHIVED");
    };
    const action = AUDIT_ACTIONS.BoardIssueLinks;
    // Receipt acquisition and target resolution share the same Board write.
    // Only a miss reaches apply, including after a conditional upload retry.
    const outcome = await runIdempotent(uow, ctx, action, key, { boardId, issueId, delta }, this.now, async (tx) => {
      const current = tx.ticketLinks.forward([issueId])[0];
      if (!current) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
      if (String(current.rev) !== delta.expectedRev) {
        throw new BoardError("BOARD_FIELD_CONFLICT", "Linked issues changed", { rev: String(current.rev) });
      }
      const existing = new Set(current.targets.map(referenceKey));
      const ids = [...new Set(current.targets.map((r) => r.databaseId))];
      const tombstones = await this.deleted.tombstones(organizationId, ids);
      const prune = current.targets.filter((r) => tombstones.has(r.databaseId));
      await this.targets.resolve(ctx, boardId, refs, { remove: delta.remove });
      await authorize(tx);
      const add = delta.add.filter((r) => !existing.has(referenceKey(r)));
      const remove = delta.remove.filter((r) => existing.has(referenceKey(r)));
      if (add.length || remove.length || prune.length) {
        tx.ticketLinks.apply(issueId, current.rev, add, [...remove, ...prune]);
        if (add.length || remove.length) {
          await tx.issues.insertActivity(organizationId, boardId, issueId, ctx.user.id, "fields_updated", ["linkedTickets"], work);
          await tx.issues.markWork(organizationId, boardId, issueId, ctx.user.id, work);
        }
        await tx.audit.insert({
          id: crypto.randomUUID(), createdAt: this.now(), organizationId, actorUserId: ctx.user.id, actorRole: ctx.member.role,
          action, targetType: "board_issue", targetId: issueId, ipAddress: request.ipAddress, userAgent: request.userAgent,
          metadata: principalAuditMetadata(ctx, { boardId, added: add.length, removed: remove.length, pruned: prune.length }),
        });
      }
      return { status: 200, ids: { issueId }, value: issueId };
    }, { authorize });
    return { issueId, replayed: outcome.replayed };
  }
}
