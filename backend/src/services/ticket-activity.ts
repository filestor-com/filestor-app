import { principalAuditMetadata } from "./audit.service";
import type { TicketTransaction } from "./ticket-file.service";
import type { TicketActivity, TicketCommand } from "./ticket-ports";

export function lastWork(command: TicketCommand, at: string) {
  return { ...command.work, userId: command.ctx.user.id, at };
}

export async function recordTicketActivity(tx: TicketTransaction, command: TicketCommand, ticketId: string,
  action: string, fields: TicketActivity["fields"], createdAt: string, audit = true, commentId?: string) {
  const { ctx, request, work, databaseId } = command;
  const eventId = action === "ticket.comment" && commentId ? commentId : crypto.randomUUID();
  tx.tickets.record({ id: eventId, ticketId, actorUserId: ctx.user.id, action, fields, createdAt, ...work });
  if (!audit) return eventId;
  await tx.audit.insert({
    id: crypto.randomUUID(), createdAt: new Date(createdAt), organizationId: ctx.organizationId,
    actorUserId: ctx.user.id, actorRole: ctx.member.role, action, targetType: "ticket", targetId: ticketId,
    metadata: principalAuditMetadata(ctx, { databaseId, fields, ...(commentId ? { commentId } : {}) }),
    ipAddress: request.ipAddress, userAgent: request.userAgent,
  });
  return eventId;
}
