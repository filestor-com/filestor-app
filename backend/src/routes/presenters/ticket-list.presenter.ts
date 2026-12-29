import type { TicketPage } from "@filestor/shared/issues";
import type { TicketListService } from "../../services/ticket-list.service";

export function toTicketPage(page: Awaited<ReturnType<TicketListService["list"]>>): TicketPage {
  return {
    matches: page.matches, nextCursor: page.nextCursor,
    items: page.items.map(({ identity, row: { updatedAt: _updatedAt, ...row }, ...display }) => ({
      ...row, ...display, key: identity.key, parentId: identity.parentId,
    })),
  };
}
