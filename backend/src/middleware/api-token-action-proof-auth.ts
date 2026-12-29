import { Elysia } from "elysia";
import type { Auth } from "../auth";
import { CredentialPolicyError, type ActionProofStatusOperation, type ApiTokenAccessPolicyService } from "../services/api-token-access-policy.service";
import type { ApiTokenActionBinding } from "../services/api-token-action-proof-ports";
import { authorizedApiTokenContext, credentialErrorResponse } from "./api-token-boundary";
import { hasSessionAuthCookie, readApiTokenCredential, sessionAuthCookieNames } from "./api-token-credentials";
import { applyActionProofPrivateHeaders, actionProofErrorResponse, type ActionProofResponseSet as ResponseSet } from "./api-token-action-proof-http";

/** No PAT and no session material on a PAT-only status route. */
export class ApiTokenActionProofAdmissionError extends Error {
  readonly code = "UNAUTHORIZED";
  constructor() { super("API token required"); }
}
export class ApiTokenActionProofInputError extends Error {
  readonly code = "ACTION_PROOF_INVALID_INPUT";
  constructor() { super("Invalid action proof request"); }
}

/** J/4.2 PAT-only status/cancel admission (§5.3), J/3 conventions: exactly
 * one PAT in the closed `action-proof` mode; a session cookie is an excluded
 * credential class (403), never a fallback actor; no CSRF surface because
 * nothing ambient authenticates. Admission precedes every input check.
 * Private headers come from the scoped `mapResponse`/`onError` hooks, never
 * the app-global `onRequest` (private-response-headers.ts). */
export function createApiTokenActionProofAuth(auth: Auth, policy?: ApiTokenAccessPolicyService) {
  const admit = (request: Request) => {
    const names = sessionAuthCookieNames(auth);
    if (readApiTokenCredential(request.headers, names) === null) {
      if (hasSessionAuthCookie(request.headers.get("cookie"), names)) throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
      throw new ApiTokenActionProofAdmissionError();
    }
    const context = authorizedApiTokenContext(request, policy);
    if (!context || context.billingAuthorized || !("authorizationMode" in context) || context.authorizationMode !== "action-proof") {
      throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
    }
    return context;
  };
  return new Elysia({ name: "filestor-api-token-action-proof-auth" })
    .mapResponse({ as: "scoped" }, ({ set }) => { applyActionProofPrivateHeaders(set.headers); })
    .onTransform({ as: "scoped" }, ({ request }) => { admit(request); })
    .derive({ as: "scoped" }, ({ request }) => ({
      actionProofBinding: (operation: ActionProofStatusOperation): ApiTokenActionBinding => {
        const context = admit(request);
        if (!("operation" in context) || context.operation !== operation) throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
        return Object.freeze({ userId: context.user.id, organizationId: context.organizationId, memberId: context.member.id,
          tokenId: context.principal.tokenId });
      },
    }))
    .onError({ as: "scoped" }, ({ error, set }) => {
      applyActionProofPrivateHeaders(set.headers);
      const credential = credentialErrorResponse(error, set);
      if (credential) return credential;
      if (error instanceof ApiTokenActionProofAdmissionError) {
        set.status = 401; set.headers["www-authenticate"] = "Bearer";
        return { error: error.message, code: error.code };
      }
      if (error instanceof ApiTokenActionProofInputError) { set.status = 400; return { error: error.message, code: error.code }; }
      const proof = actionProofErrorResponse(error, set as ResponseSet);
      if (proof) return proof;
      set.status = 500;
      return { error: "Internal server error" };
    });
}
