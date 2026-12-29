// A board's layout: its states and default view
// (docs/design/board-custom-states.md § API). The read is billing-exempt for
// sessions, like every Board read; `boards:read` tokens are billing-strict.
// Replacing the states and setting the default view are management
// (`boards:manage`, admin floor) that needs write-enabled billing and an
// Idempotency-Key.
import { BOARD_STATE_NAME_MAX, BOARD_STATES_MAX, type BoardLayout } from "@filestor/shared/boards";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { auditRequestContext } from "../middleware/audit-request-context";
import { BOARD_TOKEN_MANAGE, BOARD_TOKEN_READ } from "../middleware/board-token-policies";
import { workAttribution } from "../middleware/board-work-attribution";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardLayoutService } from "../services/board-layout.service";
import { requireRequestKey } from "../services/board-receipts";
import { toBoardLayoutDto } from "./presenters/board-layout.presenter";

const READ: AuthContextOptions = { skipBillingCheck: true };
const WRITE: AuthContextOptions = {};
const id = t.String({ minLength: 1, maxLength: 128 });
const keyHeader = t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) });
// Transport caps only, with room to spare: the service applies the limits
// (BOARD_STATES_MAX states, names of 1–BOARD_STATE_NAME_MAX characters once
// trimmed), so going over them gets the documented error, not a schema 422.
const stateList = { maxItems: BOARD_STATES_MAX * 5 };
const stateInput = t.Object({
  id: t.Optional(t.String({ maxLength: 128 })),
  name: t.String({ maxLength: BOARD_STATE_NAME_MAX * 4 }),
  category: t.String({ maxLength: 32 }),
}, { additionalProperties: false });
const removal = t.Object({ id: t.String({ maxLength: 128 }), moveTo: t.String({ maxLength: 128 }) }, { additionalProperties: false });
// A default view's filters reach the service whole: it refuses an unknown
// filter (the schema would silently drop it) and checks each value's domain.
const defaultViewFilters = t.Record(t.String({ maxLength: 64 }), t.Unknown(), { maxProperties: 16 });

export function createBoardLayoutRoutes(auth: Auth, layouts: BoardLayoutService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-layout.routes"))
    .get("/:b/layout", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      return toBoardLayoutDto(await layouts.getLayout(ctx, params.b)) satisfies BoardLayout;
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: id }) })
    .put("/:b/states", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      const result = await layouts.replaceStates(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, body);
      set.status = result.status;
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return toBoardLayoutDto(result) satisfies BoardLayout;
    }, {
      ...BOARD_TOKEN_MANAGE,
      params: t.Object({ b: id }),
      headers: keyHeader,
      body: t.Object({
        expectedRev: t.String({ minLength: 1, maxLength: 20 }),
        states: t.Array(stateInput, stateList),
        removals: t.Array(removal, stateList),
      }),
    })
    .put("/:b/default-view", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      const result = await layouts.setDefaultView(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), params.b, body);
      set.status = result.status;
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return toBoardLayoutDto(result) satisfies BoardLayout;
    }, {
      ...BOARD_TOKEN_MANAGE,
      params: t.Object({ b: id }),
      headers: keyHeader,
      body: t.Object({
        expectedRev: t.String({ minLength: 1, maxLength: 20 }),
        sort: t.String({ maxLength: 32 }),
        filters: defaultViewFilters,
      }),
    });
}
