import { BOARD_NAME_MAX } from "@filestor/shared/boards";
import type { IssueDirectory } from "@filestor/shared/issues";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { ISSUE_TOKEN_MANAGE, ISSUE_TOKEN_READ } from "../middleware/issue-token-policies";
import { auditRequestContext } from "../middleware/audit-request-context";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { IssueCatalogService, ReadableIssueDatabase } from "../services/issue-catalog.service";
import { toIssueDatabase } from "./presenters/issue-database.presenter";

const exempt = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });
const params = t.Object({ db: id });
const write = { ...ISSUE_TOKEN_MANAGE, headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }) };
const name = t.String({ maxLength: BOARD_NAME_MAX * 2 });
const readMode = t.Union([t.Literal("open"), t.Literal("restricted")]);
const groupIds = t.Array(id, { maxItems: 100 });
const expectedSettingsRev = t.String({ minLength: 1, maxLength: 20 });
const transition = { ...write, params, body: t.Object({ expectedSettingsRev }, { additionalProperties: false }) };

function result(value: { detail: ReadableIssueDatabase; replayed: boolean }, headers: Record<string, string | number>) {
  if (value.replayed) headers["idempotency-replayed"] = "true";
  return toIssueDatabase(value.detail);
}

export function createIssueDatabaseRoutes(auth: Auth, service: IssueCatalogService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("issue-databases.routes"))
    .get("/", async ({ authenticate, query }) => {
      const page = await service.list(await authenticate(exempt), query.archived === "true");
      return { canCreate: page.canCreate, items: page.items.map(toIssueDatabase) } satisfies IssueDirectory;
    }, {
      ...ISSUE_TOKEN_READ,
      query: t.Object({ archived: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])) }),
    })
    .post("/", async ({ authenticate, request, headers, body, set }) => {
      const value = await service.create(await authenticate({}), auditRequestContext(request), headers["idempotency-key"] ?? "", body);
      set.status = 201;
      return result(value, set.headers);
    }, {
      ...write,
      body: t.Object({ name, key: t.String({ maxLength: 128 }), rootId: id, readMode, groupIds }, { additionalProperties: false }),
    })
    .get("/:db", async ({ authenticate, params }) => {
      return toIssueDatabase(await service.get(await authenticate(exempt), params.db));
    }, { ...ISSUE_TOKEN_READ, params })
    .patch("/:db", async ({ authenticate, params, request, headers, body, set }) => {
      const ctx = await authenticate(exempt);
      return result(await service.update(ctx, auditRequestContext(request), headers["idempotency-key"] ?? "", params.db, body), set.headers);
    }, {
      ...write, ...apiTokenUnavailable, params,
      body: t.Object({
        pairedBoardId: t.Optional(t.Union([id, t.Null()])), name: t.Optional(name), readMode: t.Optional(readMode), groupIds: t.Optional(groupIds), expectedSettingsRev,
      }, { additionalProperties: false }),
    })
    .post("/:db/archive", async ({ authenticate, params, request, headers, body, set }) => {
      const ctx = await authenticate(exempt);
      return result(await service.setArchived(ctx, auditRequestContext(request), headers["idempotency-key"] ?? "", params.db, true, body.expectedSettingsRev), set.headers);
    }, transition)
    .post("/:db/restore", async ({ authenticate, params, request, headers, body, set }) => {
      const ctx = await authenticate({});
      return result(await service.setArchived(ctx, auditRequestContext(request), headers["idempotency-key"] ?? "", params.db, false, body.expectedSettingsRev), set.headers);
    }, transition)
    .delete("/:db", async ({ authenticate, params, request, headers, body, set }) => {
      const ctx = await authenticate(exempt);
      const value = await service.delete(ctx, auditRequestContext(request), headers["idempotency-key"] ?? "", params.db, body.expectedSettingsRev);
      set.status = 202;
      if (value.replayed) set.headers["idempotency-replayed"] = "true";
      return { id: value.id };
    }, { ...transition, ...apiTokenUnavailable });
}
