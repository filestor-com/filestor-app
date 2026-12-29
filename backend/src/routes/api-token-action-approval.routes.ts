import { Elysia, t } from "elysia";
import { replaceResponseHeaders, TOKEN_PRIVATE_RESPONSE_HEADERS } from "../middleware/private-response-headers";
import type { ApiTokenActionApprovalHttp } from "../middleware/api-token-action-approval-http";
import { apiTokenHttpError, requireApiTokenFields } from "../middleware/api-token-management-http";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { ApiTokenError } from "../services/api-token.service";

const strict = { additionalProperties: false } as const;
const params = t.Object({ id: t.String({ maxLength: 22 }) }, strict);

/** J/4.3 session-only browser approval routes (§5.4). Mounted only inside
 *  D/5's optional composition (`createApiTokenRoutes`), which index.ts
 *  supplies only while FILESTOR_API_TOKENS_ENABLED is on. Outside the Better Auth wildcard; token-denied by C/1 policy. */
export function createApiTokenActionApprovalRoutes(http: ApiTokenActionApprovalHttp) {
  return new Elysia({ name: "filestor-session-api-token-action-approvals" })
    .onError(({ error }) => error instanceof ApiTokenError ? apiTokenHttpError(error) : undefined)
    // Local to the routes below; never the app-global onRequest.
    .mapResponse(({ set }) => { replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS); })
    .get("/api/account/action-proofs", ({ request }) => http.list(request), {
      ...apiTokenUnavailable, transform: ({ query }) => requireApiTokenFields(query, []) })
    .get("/api/account/action-proofs/:id", ({ request, params }) => http.get(request, params.id), {
      ...apiTokenUnavailable, params, transform: ({ query }) => requireApiTokenFields(query, []) })
    .post("/api/account/action-proofs/:id/reauth", ({ request, params }) => http.start(request, params.id), {
      ...apiTokenUnavailable, params, transform: ({ body }) => requireApiTokenFields(body, []), body: t.Object({}, strict) })
    .post("/api/account/action-proofs/:id/approve", ({ request, params }) => http.approve(request, params.id), {
      ...apiTokenUnavailable, params, transform: ({ body }) => requireApiTokenFields(body, []), body: t.Object({}, strict) })
    .post("/api/account/action-proofs/:id/deny", ({ request, params, body }) => http.deny(request, params.id, body.revokeToken), {
      ...apiTokenUnavailable, params, transform: ({ body }) => requireApiTokenFields(body, ["revokeToken"]),
      body: t.Object({ revokeToken: t.Boolean() }, strict) });
}
