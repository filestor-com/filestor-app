import { BOARD_COMMENT_LIMIT, BOARD_COMMENT_MAX_BYTES, BOARD_PAGE_DEFAULT } from "@filestor/shared/boards";
import { AUDIT_ACTIONS } from "./audit.service";
import { decodeCursor, encodeCursor, filterDigest } from "./board-cursor";
import { IssueError } from "./issue-errors";
import type { RequestContext } from "./request-context";
import { lastWork, recordTicketActivity } from "./ticket-activity";
import type { TicketFileService } from "./ticket-file.service";
import type { TicketCommand } from "./ticket-ports";
import { requireTicket } from "./ticket-write.service";

function validate(body: string) {
  if (!body.trim() || body.includes("\0") || Buffer.byteLength(body) > BOARD_COMMENT_MAX_BYTES) throw new IssueError("TICKET_INPUT");
}

export class TicketDiscussionService {
  constructor(private readonly files: TicketFileService, private readonly now: () => Date = () => new Date()) {}

  async history(ctx: RequestContext, databaseId: string, ticketId: string, cursor?: string) {
    return this.files.read(ctx, databaseId, async (file, access) => {
      const ticket = file.tickets.get(ticketId);
      if (!ticket) throw new IssueError("TICKET_NOT_FOUND");
      const digest = filterDigest({ databaseId, ticketId });
      let before;
      try { before = decodeCursor(cursor, digest, 2); } catch { throw new IssueError("TICKET_CURSOR"); }
      const rows = file.discussion.page(ticketId, before, BOARD_PAGE_DEFAULT + 1);
      const more = rows.length > BOARD_PAGE_DEFAULT;
      if (more) rows.pop();
      const names = await this.files.members.userNames(ctx.organizationId, [...new Set(rows.map((row) => row.actorUserId))]);
      const last = rows.at(-1);
      return {
        items: rows.map((event) => {
          const comment = event.action === AUDIT_ACTIONS.TicketComment ? file.discussion.get(ticketId, event.id) : null;
          const author = comment?.author === ctx.user.id;
          const active = !!comment && !comment.redactedAt;
          return {
            event, actorName: names.get(event.actorUserId) ?? null, comment,
            proposal: event.action === AUDIT_ACTIONS.TicketPropose ? file.suggestions.get(ticketId, event.id) : null,
            canEdit: active && author && access.capabilities.write && !ticket.archivedAt,
            canRedact: active && (author || access.capabilities.manage) && ctx.principal?.kind !== "apiToken",
          };
        }),
        nextCursor: more && last ? encodeCursor([last.createdAt, last.id], digest) : null,
      };
    });
  }

  add(command: TicketCommand, ticketId: string, body: string) {
    validate(body);
    const action = AUDIT_ACTIONS.TicketComment;
    return this.files.write(command, action, { ticketId, body }, async (tx) => {
      const row = requireTicket(tx, ticketId);
      if (tx.discussion.count(ticketId) >= BOARD_COMMENT_LIMIT) throw new IssueError("TICKET_COMMENT_LIMIT");
      const commentId = crypto.randomUUID();
      const at = this.now().toISOString();
      await recordTicketActivity(tx, command, ticketId, action, [], at, true, commentId);
      tx.discussion.save({ id: commentId, ticketId, author: command.ctx.user.id, body, bodyRev: "1", editedAt: null, redactedAt: null });
      tx.tickets.save({ ...row, updatedAt: at, lastWork: lastWork(command, at) });
      return { commentId };
    });
  }

  async change(command: TicketCommand, ticketId: string, commentId: string, expectedBodyRev: string, body: string | null) {
    const redact = body === null;
    if (redact && command.ctx.principal?.kind === "apiToken") throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
    if (!redact) validate(body);
    if (!/^[1-9]\d{0,18}$/.test(expectedBodyRev)) throw new IssueError("TICKET_INPUT");
    const action = redact ? AUDIT_ACTIONS.TicketCommentRedact : AUDIT_ACTIONS.TicketCommentEdit;
    return this.files.write(command, action, { ticketId, commentId, expectedBodyRev, body }, async (tx) => {
      const ticket = requireTicket(tx, ticketId, redact);
      const prior = tx.discussion.get(ticketId, commentId);
      if (!prior) throw new IssueError("TICKET_COMMENT_NOT_FOUND");
      if (prior.author !== command.ctx.user.id && !(redact && tx.access.capabilities.manage)) {
        throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
      }
      if (prior.redactedAt) {
        if (redact) return { commentId };
        throw new IssueError("TICKET_COMMENT_REDACTED");
      }
      if (prior.bodyRev !== expectedBodyRev) {
        throw new IssueError("TICKET_FIELD_CONFLICT", { fields: { body: { revision: prior.bodyRev, value: prior.body } } });
      }
      if (body !== prior.body) {
        const at = this.now().toISOString();
        tx.discussion.save({ ...prior, body, bodyRev: String(BigInt(prior.bodyRev) + 1n),
          editedAt: redact ? prior.editedAt : at, redactedAt: redact ? at : null });
        await recordTicketActivity(tx, command, ticketId, action, [], at, true, commentId);
        if (!redact) tx.tickets.save({ ...ticket, updatedAt: at, lastWork: lastWork(command, at) });
      }
      return { commentId };
    }, redact ? "redact" : "write");
  }
}
