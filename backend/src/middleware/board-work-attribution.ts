// The Board work-attribution adapter (docs/design/board-work-tracking.md
// § 4.1): derives who did a mutation from the request's principal and the
// self-reported `Filestor-Client` header. The route passes the value to the
// service explicitly; it never joins RequestContext or audit metadata and is
// never used for authorization, rate limits or billing.
import { BoardError } from "../services/board-errors";
import type { RequestContext } from "../services/request-context";
import type { WorkAttribution } from "../services/board-ports";

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const VERSION = /^[0-9A-Za-z.+-]{1,32}$/;

/** `name[/version]` within the grammar, else `unknown`. */
export function parseClientLabel(header: string | null): string {
  if (!header) return "unknown";
  const value = header.trim();
  const slash = value.indexOf("/");
  const name = slash === -1 ? value : value.slice(0, slash);
  const version = slash === -1 ? null : value.slice(slash + 1);
  if (!NAME.test(name) || (version !== null && !VERSION.test(version))) return "unknown";
  return value;
}

/** Sessions (impersonated ones too) are `session` with no label: the header
 *  is ignored. API tokens are `token` with their parsed label. A context
 *  without a principal is refused (fail closed), never guessed a session. */
export function workAttribution(ctx: Pick<RequestContext, "principal">, request: Request): WorkAttribution {
  const principal = ctx.principal;
  if (!principal) throw new BoardError("BOARD_FORBIDDEN");
  if (principal.kind === "apiToken") {
    return { origin: "token", clientLabel: parseClientLabel(request.headers.get("filestor-client")) };
  }
  return { origin: "session", clientLabel: null };
}
