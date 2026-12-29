import type { Ticket } from "@filestor/shared/issues";
import type { ReadableTicket } from "../../services/ticket-read.service";

export function toTicket({ row, identity, databaseId, state, assigneeEffective, assigneeName, ancestors, progress }: ReadableTicket): Ticket {
  return {
    ancestors: ancestors.map(({ id, key }) => ({ id, key })), progress,
    id: row.id, parentId: identity.parentId, key: identity.key, databaseId,
    type: row.type, title: row.title, description: row.description, labels: row.labels,
    priority: row.priority, stateId: state.id, state: state.category, stateName: state.name,
    assigneeMemberId: row.assigneeMemberId, assigneeEffective, assigneeName, dueDate: row.dueDate,
    createdAt: row.createdAt, updatedAt: row.updatedAt, archivedAt: row.archivedAt,
    revisions: row.revisions, lastWork: row.lastWork,
  };
}
