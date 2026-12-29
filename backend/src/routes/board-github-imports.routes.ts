// GitHub board imports (docs/design/board-github.md § G2 contract): preview,
// start, binding status and unlink, for workspace admins and owners. Preview
// and the binding reads take `boards:manage` tokens (I1c,
// strict billing); start and unlink deny tokens until they have a proof
// classification. For sessions, start copies content, so billing applies; the
// reads and unlink are billing-exempt.
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { BOARD_TOKEN_MANAGE } from "../middleware/board-token-policies";
import { auditRequestContext } from "../middleware/audit-request-context";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import { BoardError } from "../services/board-errors";
import type { BoardGitHubImportService } from "../services/board-github-import.service";
import { requireRequestKey } from "../services/board-receipts";
import {
  toGitHubBindingDto, toGitHubBindingListDto, toGitHubImportPreviewDto, toGitHubImportStartDto,
} from "./presenters/board-github-import.presenter";

const READ: AuthContextOptions = { skipBillingCheck: true };
const WRITE: AuthContextOptions = {};
const id = t.String({ minLength: 1, maxLength: 128 });
const source = {
  accountId: id,
  repositoryId: t.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  issueState: t.Union([t.Literal("all"), t.Literal("open")]),
};

/** Import once, keep synchronized, or link pull requests only (PRLINK L1). */
const bindingMode = t.Union([t.Literal("import_once"), t.Literal("continuous"), t.Literal("pull_requests")]);

/** GitHub's wait, on a rate-limited answer. */
function retryAfter(error: unknown, headers: Record<string, string | number>): never {
  if (error instanceof BoardError && error.code === "BOARD_GITHUB_RATE_LIMITED") {
    const wait = (error.conflict as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (wait) headers["retry-after"] = String(wait);
  }
  throw error;
}

export function createBoardGitHubImportRoutes(auth: Auth, imports: BoardGitHubImportService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards/:b/github" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-github-imports.routes"))
    .post("/import-preview", async ({ authenticate, params, body, set }) => {
      const ctx = await authenticate(READ);
      try {
        return toGitHubImportPreviewDto(await imports.preview(ctx, params.b, body));
      } catch (error) {
        return retryAfter(error, set.headers as Record<string, string | number>);
      }
    }, { ...BOARD_TOKEN_MANAGE, params: t.Object({ b: id }), body: t.Object({ ...source, mode: t.Optional(bindingMode) }, { additionalProperties: false }) })
    .post("/imports", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      try {
        const outcome = await imports.start(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), params.b, body);
        set.status = 202;
        if (outcome.replayed) set.headers["idempotency-replayed"] = "true";
        return toGitHubImportStartDto(outcome);
      } catch (error) {
        return retryAfter(error, set.headers as Record<string, string | number>);
      }
    }, {
      ...apiTokenUnavailable,
      params: t.Object({ b: id }),
      headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }),
      body: t.Object({
        ...source,
        previewDigest: t.String({ pattern: "^[0-9a-f]{64}$" }),
        audienceAcknowledged: t.Literal(true),
        clearExclusions: t.Boolean(),
        mode: t.Optional(bindingMode),
      }, { additionalProperties: false }),
    })
    .get("/bindings", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      return toGitHubBindingListDto(await imports.list(ctx, params.b));
    }, { ...BOARD_TOKEN_MANAGE, params: t.Object({ b: id }) })
    .get("/bindings/:bindingId", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      return toGitHubBindingDto(await imports.get(ctx, params.b, params.bindingId));
    }, { ...BOARD_TOKEN_MANAGE, params: t.Object({ b: id, bindingId: id }) })
    .delete("/bindings/:bindingId", async ({ authenticate, params, query, headers, request, set }) => {
      const ctx = await authenticate(READ);
      const outcome = await imports.unlink(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), params.b, params.bindingId, query.copies);
      set.status = 204;
      if (outcome.replayed) set.headers["idempotency-replayed"] = "true";
      return "";
    }, {
      ...apiTokenUnavailable,
      params: t.Object({ b: id, bindingId: id }),
      query: t.Object({ copies: t.Union([t.Literal("retain"), t.Literal("delete")]) }),
      headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }),
    });
}
