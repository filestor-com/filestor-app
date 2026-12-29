// Board issue mutations (docs/design/board-m1-domain.md § Routes, M1c-2).
// Every route takes `boards:write` tokens (I1b, strict billing). For sessions,
// create, patch, move and restore need write-enabled billing; archive stays
// available while billing is blocked.
import type { BoardIssue } from "@filestor/shared/boards";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { BOARD_TOKEN_WRITE } from "../middleware/board-token-policies";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardIssueWriteService, IssueMutationResult } from "../services/board-issue-write.service";
import { requireRequestKey } from "../services/board-receipts";
import { auditRequestContext } from "../middleware/audit-request-context";
import { workAttribution } from "../middleware/board-work-attribution";
import { toBoardIssueDto } from "./presenters/board.presenter";

const WRITE: AuthContextOptions = {};
const BILLING_EXEMPT: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });
const revision = t.String({ minLength: 1, maxLength: 20 });
const keyHeader = t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) });
const fields = {
  title: t.Optional(t.String({ maxLength: 1024 })),
  description: t.Optional(t.String({ maxLength: 70_000 })),
  state: t.Optional(t.String({ maxLength: 32 })),
  stateId: t.Optional(t.String({ maxLength: 64 })),
  priority: t.Optional(t.Integer()),
  assigneeMemberId: t.Optional(t.Union([t.String({ maxLength: 128 }), t.Null()])),
  dueDate: t.Optional(t.Union([t.String({ maxLength: 16 }), t.Null()])),
};
const revisions = {
  title: t.Optional(revision), description: t.Optional(revision), state: t.Optional(revision), stateId: t.Optional(revision),
  priority: t.Optional(revision), assigneeMemberId: t.Optional(revision), dueDate: t.Optional(revision),
};

function respond(result: IssueMutationResult, set: { status?: number | string; headers: Record<string, string | number> }): BoardIssue {
  set.status = result.status;
  if (result.replayed) set.headers["idempotency-replayed"] = "true";
  return toBoardIssueDto(result.detail.readable.board.key, result.detail.issue);
}

export function createBoardIssueWriteRoutes(auth: Auth, writes: BoardIssueWriteService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-issue-write.routes"))
    .post("/:b/issues", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await writes.createIssue(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, body), set);
    }, { ...BOARD_TOKEN_WRITE, params: t.Object({ b: id }), headers: keyHeader, body: t.Object({ ...fields, title: t.String({ maxLength: 1024 }) }) })
    .patch("/:b/issues/:i", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await writes.patchIssue(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, body), set);
    }, {
      ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id }), headers: keyHeader,
      body: t.Object({ set: t.Object(fields, { additionalProperties: false }), expected: t.Object(revisions, { additionalProperties: false }) }),
    })
    .post("/:b/issues/:i/move", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await writes.moveIssue(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, body), set);
    }, {
      ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id }), headers: keyHeader,
      body: t.Object({ state: t.Optional(t.String({ maxLength: 32 })), stateId: t.Optional(t.String({ maxLength: 64 })), beforeIssueId: t.Union([id, t.Null()]), expectedStateRev: revision, expectedOrderRev: revision }),
    })
    .post("/:b/issues/:i/archive", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return respond(await writes.setIssueArchived(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, true, body.expectedArchiveRev), set);
    }, { ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id }), headers: keyHeader, body: t.Object({ expectedArchiveRev: revision }) })
    .post("/:b/issues/:i/restore", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await writes.setIssueArchived(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, false, body.expectedArchiveRev), set);
    }, { ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id }), headers: keyHeader, body: t.Object({ expectedArchiveRev: revision }) });
}
