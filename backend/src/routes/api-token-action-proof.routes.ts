import { Elysia } from "elysia";
import type { Auth } from "../auth";
import type { ActionProofStatusOperation, ApiTokenAccessPolicyService, ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { createApiTokenActionProofAuth, ApiTokenActionProofInputError } from "../middleware/api-token-action-proof-auth";
import { applyActionProofPrivateHeaders, type ApiTokenActionProofHttp } from "../middleware/api-token-action-proof-http";
import { hasTokenRequestInput } from "../middleware/api-token-self-auth";
import { presentActionProofStatus } from "./presenters/api-token-action-proof.presenter";

// No Elysia body/query/params schema and no body parsing: credential-class
// admission precedes all input handling, and ID shape is the service's 404.
const policy = (operation: ActionProofStatusOperation) => ({ parse: "none" as const, detail: { "x-filestor-api-token": {
  mode: "action-proof", operation, scopes: [], billing: "cleanup",
} satisfies ApiTokenRoutePolicy } });
const noContent = () => new Response(null, { status: 204, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });

/** J/4.2 PAT-only status and cancel of the presenting token's own action
 *  requests (§5.3). Mounted only with the optional J/4 composition. No
 *  approval, denial, reauthentication or redemption happens here. */
export function createApiTokenActionProofRoutes(auth: Auth, http: ApiTokenActionProofHttp, accessPolicy?: ApiTokenAccessPolicyService) {
  return new Elysia({ prefix: "/api/token/action-proofs" })
    .use(createApiTokenActionProofAuth(auth, accessPolicy))
    .get("/:id", async ({ request, params, set, actionProofBinding }) => {
      const binding = actionProofBinding("apiToken.actionProof.get");
      if (hasTokenRequestInput(request)) throw new ApiTokenActionProofInputError();
      const { state, request: row } = await http.gate.status(binding, params.id);
      applyActionProofPrivateHeaders(set.headers);
      return presentActionProofStatus(state, row);
    }, policy("apiToken.actionProof.get"))
    .delete("/:id", async ({ request, params, actionProofBinding }) => {
      const binding = actionProofBinding("apiToken.actionProof.cancel");
      if (hasTokenRequestInput(request)) throw new ApiTokenActionProofInputError();
      await http.gate.cancel(binding, params.id);
      return noContent();
    }, policy("apiToken.actionProof.cancel"));
}
