import type { AdminUserCounts } from "@filestor/shared/contracts";
import { Elysia } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { AdminUserCountsService } from "../services/admin-user-counts.service";
import type { AuditService } from "../services/audit.service";

export function createAdminUserCountsRoutes(
  auth: Auth,
  service: AdminUserCountsService,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  return new Elysia()
    .use(createAuthPlugin(auth, auditService, authDeps))
    .get("/api/admin/user-counts", async ({ authenticate, set }): Promise<AdminUserCounts> => {
      set.headers["cache-control"] = "private, no-store";
      return service.read(await authenticate());
    }, apiTokenUnavailable);
}
