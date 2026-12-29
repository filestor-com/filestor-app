import type { TicketEventPage } from "@filestor/shared/issues";
import type { TicketDiscussionService } from "../../services/ticket-discussion.service";

export function toTicketHistory(page: Awaited<ReturnType<TicketDiscussionService["history"]>>): TicketEventPage {
  return {
    nextCursor: page.nextCursor,
    items: page.items.map(({ event, actorName, comment, proposal, canEdit, canRedact }) => ({
      ...event, actorName, proposal,
      comment: comment ? {
        id: comment.id, body: comment.redactedAt ? null : comment.body, bodyRev: comment.bodyRev,
        editedAt: comment.editedAt, redactedAt: comment.redactedAt, canEdit, canRedact,
      } : null,
    })),
  };
}
