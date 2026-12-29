import type { TicketLayout } from "@filestor/shared/issues";
import type { TicketLayoutService } from "../../services/ticket-layout.service";

export function toTicketLayout(layout: Awaited<ReturnType<TicketLayoutService["get"]>>): TicketLayout {
  return {
    rev: String(layout.revision), states: layout.states, defaultStateIds: layout.defaultStateIds,
    assignees: layout.assignable.map(([id, member]) => ({ id, name: member.name })),
  };
}
