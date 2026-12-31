import { Elysia } from "elysia";
import type { SupportDeps } from "../middleware/support-input";
import { createSupportDiscussionRoutes } from "./support-discussion.routes";
import { createSupportDownloadRoutes } from "./support-downloads.routes";
import { createSupportLookupRoutes } from "./support-lookup.routes";
import { createSupportTickets } from "./support-tickets.routes";

export function createSupportRoutes(deps: SupportDeps) {
  return new Elysia()
    .use(createSupportTickets(deps))
    .use(createSupportDiscussionRoutes(deps))
    .use(createSupportLookupRoutes(deps))
    .use(createSupportDownloadRoutes(deps));
}
