import { API_TOKEN_SCOPES } from "../../shared/src/api-tokens";
import { requireApiTokenFields, apiTokenHttpError } from "../middleware/api-token-management-http";
import { ApiTokenError } from "../services/api-token.service";
import { Elysia, t } from "elysia";
import { replaceResponseHeaders, TOKEN_PRIVATE_RESPONSE_HEADERS } from "../middleware/private-response-headers";
import type { ApiTokenManagementHttp } from "../middleware/api-token-management-adapter";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { API_TOKEN_GOOGLE_RELAY_PATH } from "../middleware/api-token-management-relay";
import { createApiTokenActionApprovalRoutes } from "./api-token-action-approval.routes";
const name = t.String({ minLength: 1, maxLength: 160 });
const selection = { name, scopes: t.Array(t.Union(API_TOKEN_SCOPES.map(scope => t.Literal(scope))), { maxItems: API_TOKEN_SCOPES.length }),
  expiresAt: t.Optional(t.String({ format: "date-time", maxLength: 40 })) };
const strict = { additionalProperties: false } as const;
export function createApiTokenRoutes(http: ApiTokenManagementHttp) {
  return new Elysia({ name: "filestor-session-api-tokens" })
    .onError(({ error }) => error instanceof ApiTokenError ? apiTokenHttpError(error) : undefined)
    // Local to the routes below; never the app-global onRequest.
    .mapResponse(({ set }) => { replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS); })
    .get("/api/account/api-token-context", ({ request, query }) => http.contextMode(request, query.organizationId), {
      ...apiTokenUnavailable, transform: ({ query }) => requireApiTokenFields(query, ["organizationId"]),
      query: t.Object({ organizationId: t.String({ minLength: 1, maxLength: 256 }) }, strict) })
    .get("/api/account/api-tokens", ({ request, query }) => http.list(request, query), {
      ...apiTokenUnavailable, transform: ({ query }) => requireApiTokenFields(query, ["limit", "cursor"]), query: t.Object({ limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })), cursor: t.Optional(t.String({ maxLength: 1024 })) }, strict) })
    .patch("/api/account/api-tokens/:id", ({ request, params, body }) => http.rename(request, params.id, body.name), {
      ...apiTokenUnavailable, params: t.Object({ id: t.String({ maxLength: 22 }) }, strict), transform: ({ body }) => requireApiTokenFields(body, ["name"]), body: t.Object({ name }, strict) })
    .delete("/api/account/api-tokens/:id", ({ request, params }) => http.revoke(request, params.id), {
      ...apiTokenUnavailable, params: t.Object({ id: t.String({ maxLength: 22 }) }, strict) })
    .post("/api/account/api-token-reauth", ({ request, body }) => http.start(request, body), {
      ...apiTokenUnavailable, transform: ({ body }) => requireApiTokenFields(body, ["organizationId", "name", "scopes", "expiresAt"]), body: t.Object({ ...selection, organizationId: t.String({ minLength: 1, maxLength: 256 }) }, strict) })
    .get("/api/account/api-token-reauth", ({ request }) => http.review(request), apiTokenUnavailable)
    // Capture unsupported methods for bounded refusal; only exact GET dispatches.
    .all(API_TOKEN_GOOGLE_RELAY_PATH, ({ request }) => http.relayGoogleCallback(request), { ...apiTokenUnavailable, parse: "none" })
    .post("/api/account/api-token-reauth/cancel", ({ request, body }) => http.cancel(request, body), {
      ...apiTokenUnavailable, transform: ({ body }) => requireApiTokenFields(body, ["intentId"]), body: t.Object({ intentId: t.String({ minLength: 22, maxLength: 22 }) }, strict) })
    .post("/api/account/api-tokens", ({ request, body }) => http.create(request, body), {
      ...apiTokenUnavailable, transform: ({ body }) => requireApiTokenFields(body, ["intentId", "name", "scopes", "expiresAt"]), body: t.Object({ ...selection, expiresAt: t.String({ format: "date-time", maxLength: 40 }), intentId: t.String({ minLength: 22, maxLength: 22 }) }, strict) })
    // J/4.3 approval routes exist only when this optional composition also
    // supplied the J/4 action-approval ports (§5.4).
    .use(http.actionApproval ? createApiTokenActionApprovalRoutes(http.actionApproval) : new Elysia());
}
