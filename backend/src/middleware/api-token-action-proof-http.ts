import type { ProofRequiredApiTokenContext } from "../services/api-token-access-policy.service";
import type { ApiTokenWorkspaceActionInput } from "../services/api-token-action-descriptors";
import type { ApiTokenActionBoundImpact, ApiTokenActionGateService } from "../services/api-token-action-gate.service";
import { ApiTokenActionProofError } from "../services/api-token-action-proof.service";
import type { ApiTokenActionRequestRecord, ApiTokenActionRequestState } from "../services/api-token-action-proof-ports";
import { API_TOKEN_ACTION_PROOF_HEADER, type ApiTokenActionProofDto } from "../../shared/src/api-tokens";
import { trustedApiTokenAddress } from "./api-token-management-http";
import { replaceResponseHeaders, TOKEN_PRIVATE_RESPONSE_HEADERS, type ResponseHeaderRecord } from "./private-response-headers";

/** 403 ACTION_REAUTH_REQUIRED carrying the non-secret continuation (§5.2). */
export class ApiTokenActionProofContinuation extends Error {
  readonly code = "ACTION_REAUTH_REQUIRED";
  readonly actionProof: ApiTokenActionProofDto;
  constructor(actionProof: ApiTokenActionProofDto) {
    super("Fresh human authentication is required");
    this.name = "ApiTokenActionProofContinuation";
    this.actionProof = actionProof;
  }
}

/** Pure presenter supplied at composition (presenter layer). */
export type ApiTokenActionProofPresenter = (state: ApiTokenActionRequestState, request: ApiTokenActionRequestRecord | null) => ApiTokenActionProofDto;

/** Request-scoped adapter for the J/4.2 gate: reads the one redemption
 *  header (never a query, body or cookie), the trusted-proxy address, and
 *  maps the use-case outcome. Business decisions stay in the gate service. */
export class ApiTokenActionProofHttp {
  constructor(readonly gate: ApiTokenActionGateService, private readonly present: ApiTokenActionProofPresenter) {}

  address(request: Request): string | null {
    return trustedApiTokenAddress(request);
  }

  /** Returns the fresh redeemed context (and the reviewed impact for a
   *  cascading delete), or throws the continuation/refusal. */
  async admit(request: Request, context: ProofRequiredApiTokenContext, routeKey: string,
    input: ApiTokenWorkspaceActionInput): Promise<{ context: ProofRequiredApiTokenContext; impact: ApiTokenActionBoundImpact | null }> {
    const reference = request.headers.has(API_TOKEN_ACTION_PROOF_HEADER) ? request.headers.get(API_TOKEN_ACTION_PROOF_HEADER) : null;
    const outcome = await this.gate.admit({ context, routeKey, input, reference, address: this.address(request) });
    if (outcome.kind === "redeemed") return { context: outcome.context, impact: outcome.impact };
    if (outcome.kind === "limited") throw new ApiTokenActionProofError("ACTION_PROOF_LIMITED", outcome.retryAfter);
    throw new ApiTokenActionProofContinuation(this.present(outcome.state, outcome.request));
  }
}

export const ACTION_PROOF_ERROR_STATUS = Object.freeze({ INVALID_API_TOKEN: 401, FORBIDDEN: 403, ACTION_PROOF_LIMITED: 429,
  ACTION_PROOF_NOT_FOUND: 404, ACTION_PROOF_UNAVAILABLE: 503, ACTION_PROOF_IMPACT_CHANGED: 409, ACTION_PROOF_CLOSED: 409,
  // K/1b: session approval routes only (a PAT never reaches them).
  ACTION_PROOF_MFA_REQUIRED: 403 } as const);
export const ACTION_PROOF_PRIVATE_HEADERS = TOKEN_PRIVATE_RESPONSE_HEADERS;
/** Private-response headers, replacing any differently cased default (the
 *  app-wide Referrer-Policy) so the reply carries exactly one value. */
export function applyActionProofPrivateHeaders(headers: ResponseHeaderRecord): void {
  replaceResponseHeaders(headers, ACTION_PROOF_PRIVATE_HEADERS);
}
export type ActionProofResponseSet = { status?: number | string; headers: Record<string, string | number> };

/** Maps the continuation and the gate's bounded errors; nothing else. No
 *  digest, display, body value, SQL or adapter detail is ever returned. */
export function actionProofErrorResponse(error: unknown, set: ActionProofResponseSet) {
  if (error instanceof ApiTokenActionProofContinuation) {
    set.status = 403; applyActionProofPrivateHeaders(set.headers);
    return { error: error.message, code: error.code, actionProof: error.actionProof };
  }
  if (!(error instanceof ApiTokenActionProofError)) return;
  applyActionProofPrivateHeaders(set.headers);
  set.status = ACTION_PROOF_ERROR_STATUS[error.code];
  if (error.code === "ACTION_PROOF_LIMITED") set.headers["retry-after"] = String(error.retryAfter ?? 300);
  return { error: error.message, code: error.code };
}
