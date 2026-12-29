// GitHub connect flow routes (docs/design/board-github.md § G1 contract).
// Session only. The callback reads only code, state, installation_id and
// setup_action, and always answers 303 to a server-built URL. With a separate
// auth host, GitHub's backend-host callback is first relayed once to APP_URL,
// so it returns through the /api proxy with the session cookie (FIX-85).
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { auditRequestContext } from "../middleware/audit-request-context";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import { GITHUB_RELAYED_CALLBACK_PATH, relayCallback } from "../middleware/oauth-callback-relay";
import type { AuditService } from "../services/audit.service";
import type { BoardGitHubConnectService } from "../services/board-github-connect.service";
import type { RequestContext } from "../services/request-context";
import { toGitHubConnectFlowDto, toGitHubConnectStartDto } from "./presenters/board-github.presenter";

/** Connecting imports nothing, so billing never blocks it. */
const BILLING_EXEMPT: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });
const callbackQuery = t.Object({
  code: t.Optional(t.String({ maxLength: 512 })),
  state: t.Optional(t.String({ maxLength: 128 })),
  installation_id: t.Optional(t.String({ maxLength: 20 })),
  setup_action: t.Optional(t.String({ maxLength: 32 })),
}, { additionalProperties: true });

interface CallbackContext {
  authenticate: (opts?: AuthContextOptions) => Promise<RequestContext>;
  query: { code?: string; state?: string; installation_id?: string; setup_action?: string };
  request: Request;
}

export function createBoardGitHubConnectRoutes(
  auth: Auth, connect: BoardGitHubConnectService, auditService: AuditService, authDeps: AuthPluginDeps,
  relayOrigin: string | null = null,
) {
  const callback = async ({ authenticate, query, request }: CallbackContext) => {
    // No usable session still ends the flow and returns to Settings.
    let ctx: RequestContext | null = null;
    try {
      ctx = await authenticate(BILLING_EXEMPT);
    } catch {
      ctx = null;
    }
    const location = await connect.callback(ctx, {
      code: query.code, state: query.state, installationId: query.installation_id, setupAction: query.setup_action,
    }, auditRequestContext(request));
    // A Response carrying its own private headers: the app-wide defaults
    // only fill headers that are absent, so each has exactly one value.
    return new Response(null, { status: 303, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  };
  return new Elysia({ prefix: "/api/integrations/github" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-github-connect.routes"))
    .post("/connect", async ({ authenticate, body, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      set.status = 201;
      return toGitHubConnectStartDto(await connect.start(ctx, body.returnTo));
    }, { ...apiTokenUnavailable, body: t.Object({ returnTo: t.Literal("settings") }) })
    .get("/connect/:flowId", async ({ authenticate, params, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      set.headers["cache-control"] = "no-store";
      return toGitHubConnectFlowDto(await connect.status(ctx, params.flowId));
    }, { ...apiTokenUnavailable, params: t.Object({ flowId: id }) })
    .get("/callback", (context) => relayOrigin
      ? relayCallback(context.request, relayOrigin, GITHUB_RELAYED_CALLBACK_PATH)
      : callback(context), { ...apiTokenUnavailable, query: callbackQuery })
    // The relayed hop, back through APP_URL's /api proxy with the session.
    // It never relays again.
    .get("/relayed-callback", callback, { ...apiTokenUnavailable, query: callbackQuery });
}
