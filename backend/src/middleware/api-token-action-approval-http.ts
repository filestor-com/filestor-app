import type { Auth } from "../auth";
import type { ApiTokenActionApprovalItem, ApiTokenActionApprovalService } from "../services/api-token-action-approval.service";
import type { ApiTokenActionRequestRecord, ApiTokenActionRequestState } from "../services/api-token-action-proof-ports";
import { ApiTokenActionProofError } from "../services/api-token-action-proof.service";
import { ApiTokenIntentError } from "../services/api-token-intent.service";
import type { ApiTokenManagementService } from "../services/api-token-management.service";
import type { ApiTokenFlowState } from "../services/api-token-management-ports";
import type { ApiTokenRateBudgetService } from "../services/api-token-rate-budget.service";
import type { ApiTokenManagementCrypto } from "../security/api-token-management-crypto";
import type {
  ApiTokenActionApprovalDetailDto, ApiTokenActionApprovalDto, ApiTokenActionApprovalListDto, ApiTokenActionProofDto, ApiTokenActionReviewDto,
} from "../../shared/src/api-tokens";
import { ACTION_PROOF_ERROR_STATUS } from "./api-token-action-proof-http";
import {
  API_TOKEN_FLOW_COOKIE, apiTokenFlowCookie, apiTokenHttpError, optionalApiTokenCookie, requireApiTokenReadOrigin,
  requireApiTokenSessionCredentials, resolveApiTokenSessionUser, trustedApiTokenAddress, uniqueApiTokenCookie, withApiTokenFreshProof,
} from "./api-token-management-http";
import {
  API_TOKEN_CORRELATION_COOKIE, apiTokenCorrelationSetCookie, clearApiTokenCorrelationCookie, readApiTokenCorrelationCookie,
  requireApiTokenIntentOrigin,
} from "./api-token-intent-csrf";
import type { ApiTokenManagementHttpOptions } from "./api-token-management-adapter";

/** Pure presenters supplied at composition (presenter layer). */
export interface ApiTokenActionApprovalPresenters {
  approval(item: ApiTokenActionApprovalItem): ApiTokenActionApprovalDto;
  status(state: ApiTokenActionRequestState, row: ApiTokenActionRequestRecord): ApiTokenActionProofDto;
  progress(actionRequestId: string, state: ApiTokenFlowState): ApiTokenActionReviewDto;
}

const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const headers = new Headers({ "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return Response.json(body, { status, headers });
};
/** D/5's bounded mapping plus the J/4 request codes; no adapter detail. */
function approvalHttpError(error: unknown): Response {
  if (error instanceof ApiTokenActionProofError) {
    return json({ error: error.message, code: error.code }, ACTION_PROOF_ERROR_STATUS[error.code]);
  }
  return apiTokenHttpError(error);
}
async function operation(work: () => Promise<Response>): Promise<Response> {
  try { return await work(); } catch (error) { return approvalHttpError(error); }
}

/** J/4.3 session-only approval adapter (§5.4, §4.7). Request-scoped gates
 *  only: exact Origin and same-origin Fetch Metadata on every mutation (D/1
 *  primitive), D/5's read-origin rule on reads, a live non-impersonated
 *  session actor resolved by D/5 (a PAT is 403 AUTH_METHOD_NOT_ALLOWED), and
 *  D/5's signed flow and correlation cookies. Every decision is the
 *  approval service's; nothing here approves, denies or reads a request. */
export class ApiTokenActionApprovalHttp {
  constructor(private readonly auth: Auth, private readonly approvals: ApiTokenActionApprovalService,
    private readonly management: Pick<ApiTokenManagementService, "review">, private readonly budget: Pick<ApiTokenRateBudgetService, "require">,
    private readonly crypto: ApiTokenManagementCrypto, private readonly options: ApiTokenManagementHttpOptions,
    private readonly views: ApiTokenActionApprovalPresenters) { this.options = Object.freeze({ ...options }); }

  private origin(request: Request) { requireApiTokenIntentOrigin(request.headers, this.options.origin, this.options.production); }
  private readOrigin(request: Request) { requireApiTokenReadOrigin(request, this.options.origin, this.options.production); }
  private flow(request: Request) {
    requireApiTokenSessionCredentials(request, this.auth);
    const state = this.crypto.readFlow(uniqueApiTokenCookie(request.headers.get("cookie"), API_TOKEN_FLOW_COOKIE), new Date());
    uniqueApiTokenCookie(request.headers.get("cookie"), API_TOKEN_CORRELATION_COOKIE);
    return { state, correlation: readApiTokenCorrelationCookie(request.headers.get("cookie")) };
  }
  private cleared() { return [apiTokenFlowCookie("", this.options.production), clearApiTokenCorrelationCookie(this.options.production)]; }

  list(request: Request) { return operation(async () => {
    this.readOrigin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    const body: ApiTokenActionApprovalListDto = { items: (await this.approvals.list(actor.userId)).map(item => this.views.approval(item)) };
    return json(body);
  }); }

  get(request: Request, id: string) { return operation(async () => {
    this.readOrigin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    const item = await this.approvals.get(actor.userId, id);
    const body: ApiTokenActionApprovalDetailDto = { request: this.views.approval(item), reauth: await this.progress(request, actor, id) };
    return json(body);
  }); }

  /** The D/5-style reauth phase of this browser's signed approval flow for
   *  THIS request, validated against the persisted intent and correlation
   *  like D/5's progress read. Anything else is simply no progress. */
  private async progress(request: Request, actor: { userId: string; sessionId: string }, id: string) {
    try {
      if (optionalApiTokenCookie(request.headers.get("cookie"), API_TOKEN_FLOW_COOKIE) === undefined) return null;
      const { state, correlation } = this.flow(request);
      if (state.expected.actionRequestId !== id || state.phase === "mfa" || actor.userId !== state.expected.userId
        || actor.sessionId !== (state.finalSessionId ?? state.expected.initialSessionId)) return null;
      await this.management.review(state, correlation);
      return { phase: state.phase, expiresAt: new Date(state.expiresAt).toISOString() };
    } catch { return null; }
  }

  /** `POST .../:id/reauth`: charges D/5's intent-start class, then starts the
   *  D/1 approval intent and sets D/5's correlation and signed flow cookies. */
  start(request: Request, id: string) { return operation(async () => {
    this.origin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    await this.budget.require("intent", actor, trustedApiTokenAddress(request));
    const result = await this.approvals.start(actor, id);
    return json(this.views.progress(result.intent.actionRequestId, result.state), 201,
      [apiTokenCorrelationSetCookie(result.correlation, this.options.production), apiTokenFlowCookie(this.crypto.signFlow(result.state), this.options.production)]);
  }); }

  /** `POST .../:id/approve`: the deliberate approval. The signed flow must be
   *  this request's verified approval flow for this session actor and its
   *  final session; fresh-proof failures are 403 REAUTH_REQUIRED (D/5 R3). */
  approve(request: Request, id: string) { return operation(async () => {
    this.origin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    const approved = await withApiTokenFreshProof(async () => {
      const { state, correlation } = this.flow(request);
      if (state.phase !== "verified" || !("attemptId" in state.expected) || state.expected.actionRequestId !== id
        || state.expected.userId !== actor.userId || state.finalSessionId !== actor.sessionId) throw new ApiTokenIntentError();
      return this.approvals.approve(actor, id, state.expected, correlation);
    }, () => this.approvals.recordApproveDenial(actor.userId, id));
    return json(this.views.status(approved.state, approved), 200, this.cleared());
  }); }

  /** `POST .../:id/deny`: no reauthentication; Origin and session only. */
  deny(request: Request, id: string, revokeToken: boolean) { return operation(async () => {
    this.origin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    const result = await this.approvals.deny(actor, id, revokeToken);
    return json(this.views.status(result.state, result.request));
  }); }
}
