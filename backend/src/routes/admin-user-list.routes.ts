import { ADMIN_USER_FILTERS } from "@filestor/shared/contracts";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { AdminUserListService } from "../services/admin-user-list.service";
import type { AuditService } from "../services/audit.service";
import { toAdminUserPage } from "./presenters/admin-user-list.presenter";

export function createAdminUserListRoutes(
  auth: Auth,
  service: AdminUserListService,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  return new Elysia()
    .use(createAuthPlugin(auth, auditService, authDeps))
    .get("/api/admin/users", async ({ authenticate, set, query }) => {
      set.headers["cache-control"] = "private, no-store";
      return toAdminUserPage(await service.list(await authenticate(), query.filter ?? "total", query.page ?? 1));
    }, {
      ...apiTokenUnavailable,
      query: t.Object({
        filter: t.Optional(t.Union(ADMIN_USER_FILTERS.map(value => t.Literal(value)))),
        page: t.Optional(t.Numeric({ minimum: 1, maximum: 100_000_000, multipleOf: 1 })),
      }, { additionalProperties: false }),
    });
}
