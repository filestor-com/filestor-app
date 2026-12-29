import { auditRequestContext } from "./audit-request-context";
import { workAttribution } from "./board-work-attribution";
import type { RequestContext } from "../services/request-context";
import type { TicketCommand } from "../services/ticket-ports";

export function ticketCommand(ctx: RequestContext, request: Request, databaseId: string, requestKey?: string): TicketCommand {
  return { ctx, databaseId, requestKey: requestKey ?? "", request: auditRequestContext(request), work: workAttribution(ctx, request) };
}
