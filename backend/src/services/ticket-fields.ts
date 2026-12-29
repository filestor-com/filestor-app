import { BOARD_PRIORITIES, BOARD_TITLE_MAX } from "@filestor/shared/boards";
import { TICKET_TYPES, type TicketField, type TicketFields } from "@filestor/shared/issues";
import { IssueError } from "./issue-errors";
import type { TicketState } from "./ticket-ports";

export const ticketFields: TicketField[] = ["title", "type", "description", "stateId", "priority", "assigneeMemberId", "dueDate", "labels"];

function invalid(): never { throw new IssueError("TICKET_INPUT"); }

export function validateTicket(fields: TicketFields, states: TicketState[]) {
  const { title, description, type, priority, dueDate, assigneeMemberId, labels } = fields;
  if (!title.trim() || title.trim().length > BOARD_TITLE_MAX || /[\r\n\0]/.test(title) ||
      Buffer.byteLength(description) > 65536 || description.includes("\0") ||
      !TICKET_TYPES.includes(type) || !BOARD_PRIORITIES.includes(priority)) invalid();
  if (assigneeMemberId !== null && (!assigneeMemberId || assigneeMemberId.length > 128)) invalid();
  if (dueDate !== null) {
    const date = new Date(dueDate + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dueDate) invalid();
  }
  if (labels.length > 32 || labels.some((s) => !s.trim() || s.trim().length > 64 || /[\r\n\0]/.test(s))) invalid();
  const state = states.find((state) => state.id === fields.stateId);
  if (!state) throw new IssueError("TICKET_STATE_NOT_FOUND");
  return {
    title: title.trim(), type, description, stateId: state.id, state: state.category, priority, assigneeMemberId, dueDate,
    labels: [...new Set(labels.map((label) => label.trim()))],
  };
}
