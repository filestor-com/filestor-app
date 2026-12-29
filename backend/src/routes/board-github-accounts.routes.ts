// Connected GitHub account routes (docs/design/board-github.md § G1
// contract). Session only, workspace admins and owners, billing-exempt:
// nothing here imports content.
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { auditRequestContext } from "../middleware/audit-request-context";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardGitHubAccountService } from "../services/board-github-account.service";
import { BoardError } from "../services/board-errors";
import { toGitHubAccountDto, toGitHubAccountPageDto, toGitHubRepositoryPageDto } from "./presenters/board-github.presenter";

const BILLING_EXEMPT: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });

export function createBoardGitHubAccountRoutes(auth: Auth, accounts: BoardGitHubAccountService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/integrations/github/accounts" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-github-accounts.routes"))
    .get("", async ({ authenticate, query }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return toGitHubAccountPageDto(await accounts.list(ctx, query.cursor));
    }, { ...apiTokenUnavailable, query: t.Object({ cursor: t.Optional(t.String({ minLength: 1, maxLength: 512 })) }) })
    .get("/:id", async ({ authenticate, params }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return toGitHubAccountDto(await accounts.get(ctx, params.id));
    }, { ...apiTokenUnavailable, params: t.Object({ id }) })
    .post("/:id/check", async ({ authenticate, params }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return toGitHubAccountDto(await accounts.check(ctx, params.id));
    }, { ...apiTokenUnavailable, params: t.Object({ id }) })
    .get("/:id/repositories", async ({ authenticate, params, query, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      try {
        return toGitHubRepositoryPageDto(await accounts.repositories(ctx, params.id, query.page ?? 1));
      } catch (error) {
        if (error instanceof BoardError && error.code === "BOARD_GITHUB_RATE_LIMITED") {
          const wait = (error.conflict as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
          if (wait) set.headers["retry-after"] = String(wait);
        }
        throw error;
      }
    }, { ...apiTokenUnavailable, params: t.Object({ id }), query: t.Object({ page: t.Optional(t.Numeric({ minimum: 1, maximum: 1000, multipleOf: 1 })) }) })
    .delete("/:id", async ({ authenticate, params, request, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      await accounts.disconnect(ctx, params.id, auditRequestContext(request));
      set.status = 204;
      return "";
    }, { ...apiTokenUnavailable, params: t.Object({ id }) });
}
