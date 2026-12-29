// Linked pull requests (docs/design/board-work-tracking.md § 3.10): an
// imported issue's pull request list (board readers) and Hide pull request
// (workspace admins and owners). Billing-exempt for sessions. The list takes
// `boards:read` tokens (I1a) and Hide `boards:manage` (I1c), both billing-strict.
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { BOARD_TOKEN_MANAGE, BOARD_TOKEN_READ } from "../middleware/board-token-policies";
import { auditRequestContext } from "../middleware/audit-request-context";
import { workAttribution } from "../middleware/board-work-attribution";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardPullRequestService } from "../services/board-pull-request.service";
import { requireRequestKey } from "../services/board-receipts";
import { toIssuePullRequestListDto, toPullRequestHideDto } from "./presenters/board-pull-request.presenter";

const BILLING_EXEMPT: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });

export function createBoardPullRequestRoutes(auth: Auth, pulls: BoardPullRequestService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards/:b" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-pull-requests.routes"))
    .get("/issues/:i/pull-requests", async ({ authenticate, params }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return toIssuePullRequestListDto(await pulls.list(ctx, params.b, params.i));
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: id, i: id }) })
    .post("/pull-requests/:pr/hide", async ({ authenticate, params, headers, request, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      const result = await pulls.hide(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.pr);
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return toPullRequestHideDto(result);
    }, { ...BOARD_TOKEN_MANAGE, params: t.Object({ b: id, pr: id }), headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }) });
}
