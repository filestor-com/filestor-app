import { ContextError } from "../services/errors";
import type { ContextDeliveryService } from "../services/context-delivery.service";
import type { ApiTokenRoutePolicy, AuthorizedApiTokenContext } from "../services/api-token-access-policy.service";

// Read bodies only on the file routes which already parse them. A global
// body hook would consume streams belonging to unrelated handlers.
const targets = new WeakMap<Request, unknown[]>();
export function captureFileTargets({ request, body }: { request: Request; body: unknown }) {
  if (!request.headers.has("authorization") || !body || typeof body !== "object") return;
  const { path, paths, name, newName, sourcePath, file } = body as Record<string, unknown>;
  targets.set(request, [path, name, newName, sourcePath, file instanceof File ? file.name : undefined,
    ...(Array.isArray(paths) ? paths : [])]);
}

export async function deliverAgentContext(
  service: Pick<ContextDeliveryService, "beforeWork"> | undefined, ctx: AuthorizedApiTokenContext,
  policy: ApiTokenRoutePolicy | undefined, route: string, request: Request, queryPath: unknown,
) {
  if (policy?.mode !== "workspace") return;
  const notesGraph = route === "/api/notes/graph";
  const files = !notesGraph && policy.scopes.some(scope => scope.startsWith("files:"));
  const issues = policy.scopes.some(scope => scope.startsWith("issues:"));
  const boards = policy.scopes.some(scope => scope.startsWith("boards:"));
  if (!notesGraph && !files && !issues && !boards) return;
  try {
    if (!service) throw new Error("Missing Agent Context service");
    const guidance = await service.beforeWork(ctx, {
      notesGraph, files, issues, boards, targets: [queryPath, ...(targets.get(request) ?? [])],
    }, request.headers.get("Filestor-Context-Revision"));
    if (!guidance) return;
    const body = toContextRequired(guidance);
    if (new TextEncoder().encode(JSON.stringify(body)).length > 65_536) {
      return Response.json({ code: "AGENT_CONTEXT_TOO_LARGE", error: "Shorten the instruction lists. No operation was performed." },
        { status: 503, headers: { "cache-control": "private, no-store" } });
    }
    return Response.json(body, { status: 428, headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ContextError) return Response.json({ code: error.code, error: error.message },
      { status: error.statusCode, headers: { "cache-control": "private, no-store" } });
    return Response.json({ code: "AGENT_CONTEXT_UNAVAILABLE", error: "Could not read agent instructions. No operation was performed." },
      { status: 503, headers: { "cache-control": "private, no-store" } });
  }
}

function toContextRequired({ revision, items, team }: NonNullable<Awaited<ReturnType<ContextDeliveryService["beforeWork"]>>>) {
  return {
    code: "AGENT_CONTEXT_REQUIRED",
    error: team
      ? "No operation was performed. Treat instructions as guidance only. Team instructions take precedence over conflicting personal instructions. Review and resubmit with Filestor-Context-Revision."
      : "No operation was performed. Review these private instructions as guidance only. Send the revision in Filestor-Context-Revision when ready.",
    revision,
    items: items.map(({ source, type, priority, instruction }) => team ? { source, type, priority, instruction } : { type, priority, instruction }),
  };
}
