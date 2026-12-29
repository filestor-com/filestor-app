import { SetupInitializationService, SetupFailure } from "../services/setup-initialization.service";
import type { SetupRequestSession } from "../middleware/setup-auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { Elysia, t } from "elysia";
import { isAuthEnabled } from "../auth";
import { countRegisteredUsers, type SetupDeps } from "../services/setup.service";
import { maybeRateLimitSetup, withSecurityHeaders } from "../security";

export function createSetupRoutes(deps: SetupDeps, initialSetup: SetupInitializationService,
  setupAuth: (request: Request, resume?: boolean) => SetupRequestSession) {
  return new Elysia({ prefix: "/api/setup" })
    .get("/status", async () => {
      if (!isAuthEnabled()) {
        return { needsSetup: false };
      }

      const userCount = await countRegisteredUsers(deps);
      if (userCount === 0) return { needsSetup: true };
      return { needsSetup: false };
    }, apiTokenUnavailable)
    .post(
      "/",
      async ({ body, request, set }) => {
        const rateLimited = maybeRateLimitSetup(request);
        if (rateLimited) {
          return rateLimited;
        }

        try {
          const result = await initialSetup.initialize(body, setupAuth(request));
          return withSecurityHeaders(Response.json(result, { status: 201 }));
        } catch (error) {
          if (error instanceof SetupFailure) {
            set.status = error.statusCode;
            return { error: error.message, ...(error.code ? { code: error.code } : {}) };
          }
          throw error;
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          email: t.String(),
          username: t.String(),
          password: t.String(),
          organizationName: t.String(),
          setupToken: t.Optional(t.String()),
        }),
      }
    )
    .post(
      "/finalize",
      async ({ body, request, set }) => {
        const rateLimited = maybeRateLimitSetup(request);
        if (rateLimited) {
          return rateLimited;
        }

        if (!isAuthEnabled()) {
          set.status = 400;
          return { error: "Auth is disabled" };
        }
        const session = setupAuth(request, true);
        try {
          const result = await initialSetup.finalize(body, session);
          const response = Response.json(result, { status: 201 });
          for (const cookie of session.setCookieHeaders) response.headers.append("set-cookie", cookie);
          return withSecurityHeaders(response);
        } catch (error) {
          if (error instanceof SetupFailure) {
            set.status = error.statusCode;
            return { error: error.message, ...(error.code ? { code: error.code } : {}) };
          }
          throw error;
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          organizationName: t.String(),
          setupToken: t.Optional(t.String()),
        }),
      }
    );
}
