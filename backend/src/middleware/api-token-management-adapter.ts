import type { Auth } from "../auth";
import type { ApiTokenIssuanceCompletionAdapter, ApiTokenCompletionResult } from "../auth/api-token-issuance-completion";
import type { ApiTokenManagementService } from "../services/api-token-management.service";
import type { ApiTokenRateBudgetService } from "../services/api-token-rate-budget.service";
import type { ApiTokenFlowState } from "../services/api-token-management-ports";
import type { ApiTokenManagementCrypto } from "../security/api-token-management-crypto";
import { inheritSocketPeer } from "../security";
import type { ApiTokenActionApprovalHttp } from "./api-token-action-approval-http";
import type { AuthProvenanceDigestPort } from "../services/api-token-auth-provenance-ports";
import { ApiTokenIntentError } from "../services/api-token-intent.service";
import { ApiTokenError } from "../services/api-token.service";
import { API_TOKEN_FLOW_COOKIE, API_TOKEN_REAUTH_HEADER, uniqueApiTokenCookie, optionalApiTokenCookie, apiTokenFlowCookie, resolveApiTokenSessionUser,
  requireApiTokenSessionCredentials, requireApiTokenReadOrigin, trustedApiTokenAddress, apiTokenHttpOperation, apiTokenHttpError } from "./api-token-management-http";
import { hasApiTokenSessionMaterial, readApiTokenMfaChallenge, withApiTokenFreshProof } from "./api-token-management-http";
import { apiTokenCallbackStates } from "./api-token-management-callback";
import { API_TOKEN_GOOGLE_RELAY_PATH, apiTokenRelayQuery, apiTokenRelayRedirect } from "./api-token-management-relay";
import { API_TOKEN_CORRELATION_COOKIE, apiTokenCorrelationSetCookie, clearApiTokenCorrelationCookie, readApiTokenCorrelationCookie, requireApiTokenIntentOrigin } from "./api-token-intent-csrf";
import type { ApiTokenScope } from "../../shared/src/api-tokens";
import type { ApiTokenMetadataRecord } from "../services/api-token-ports";
import type { ApiTokenActionIntentRecord, ApiTokenIntentRecord } from "../services/api-token-intent-ports";
import type { ApiTokenActionReviewDto, ApiTokenCancelInput, ApiTokenMetadataDto, ApiTokenReviewDto } from "../../shared/src/api-tokens";
export interface ApiTokenManagementPresenters {
  metadata(row: ApiTokenMetadataRecord): ApiTokenMetadataDto;
  review(row: ApiTokenIntentRecord, state: ApiTokenFlowState): ApiTokenReviewDto;
  /** J/4.3 approval-flow progress (purpose and request ID from signed state). */
  actionReview(row: ApiTokenActionIntentRecord, state: ApiTokenFlowState): ApiTokenActionReviewDto;
}
const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const headers = new Headers({ "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return body === undefined ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
};
export interface ApiTokenReviewInput { name: string; scopes: ApiTokenScope[]; expiresAt?: string; }
export interface ApiTokenManagementHttpOptions { origin: string; authOrigin: string; production: boolean; }
/** Request-scoped session/Origin/cookie/budget gates and protocol adapters only.
 * Business authorization and primary mutations remain in the services. */
export class ApiTokenManagementHttp {
  constructor(private readonly auth: Auth, private readonly management: ApiTokenManagementService,
    private readonly completion: ApiTokenIssuanceCompletionAdapter, private readonly budget: ApiTokenRateBudgetService,
    private readonly crypto: ApiTokenManagementCrypto, private readonly digest: AuthProvenanceDigestPort,
    private readonly options: ApiTokenManagementHttpOptions, private readonly views: ApiTokenManagementPresenters,
    private readonly authEnvelope: (request: Request, dispatch: (request: Request) => Promise<Response>) => Promise<Response>,
    /** J/4.3 session approval adapter, present only when the composition was
     *  given the J/4 action-approval ports. */
    readonly actionApproval?: ApiTokenActionApprovalHttp) { this.options = Object.freeze({ ...options }); }
  private origin(request: Request) { requireApiTokenIntentOrigin(request.headers, this.options.origin, this.options.production); }
  private readOrigin(request: Request) { requireApiTokenReadOrigin(request, this.options.origin, this.options.production); }
  private flow(request: Request) {
    requireApiTokenSessionCredentials(request, this.auth);
    const state = this.crypto.readFlow(uniqueApiTokenCookie(request.headers.get("cookie"), API_TOKEN_FLOW_COOKIE), new Date());
    uniqueApiTokenCookie(request.headers.get("cookie"), API_TOKEN_CORRELATION_COOKIE);
    return { state, correlation: readApiTokenCorrelationCookie(request.headers.get("cookie")) };
  }
  private address(request: Request) { return trustedApiTokenAddress(request); }
  private flowCookie(state: ApiTokenFlowState) { return apiTokenFlowCookie(this.crypto.signFlow(state), this.options.production); }
  private cleared() { return [apiTokenFlowCookie("", this.options.production), clearApiTokenCorrelationCookie(this.options.production)]; }
  contextMode(request: Request, organizationId: string) { return apiTokenHttpOperation(async () => {
    this.readOrigin(request);
    const actor = await resolveApiTokenSessionUser(request, this.auth);
    return json({ mode: await this.management.contextMode(actor.userId, organizationId) });
  }); }
  list(request: Request, query: { limit?: number; cursor?: string }) { return apiTokenHttpOperation(async () => {
    this.readOrigin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    const result = await this.management.list(actor.userId, { limit: query.limit, after: this.crypto.readCursor(actor.userId, query.cursor) });
    return json({ items: result.items.map(this.views.metadata), nextCursor: result.nextCursor ? this.crypto.signCursor(actor.userId, result.nextCursor) : null });
  }); }
  rename(request: Request, id: string, name: string) { return apiTokenHttpOperation(async () => {
    this.origin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    return json(this.views.metadata(await this.management.rename(actor.userId, id, name)));
  }); }
  revoke(request: Request, id: string) { return apiTokenHttpOperation(async () => {
    this.origin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    await this.management.revoke(actor.userId, id); return json(undefined, 204);
  }); }
  start(request: Request, input: ApiTokenReviewInput & { organizationId: string }) { return apiTokenHttpOperation(async () => {
    this.origin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    await this.budget.require("intent", actor, this.address(request));
    const result = await this.management.start(actor, { ...input, expiresAt: input.expiresAt === undefined ? undefined : new Date(input.expiresAt) });
    return json(this.views.review(result.intent, result.state), 201,
      [apiTokenCorrelationSetCookie(result.correlation, this.options.production), this.flowCookie(result.state)]);
  }); }
  review(request: Request) { return apiTokenHttpOperation(async () => {
    this.readOrigin(request);
    if (!hasApiTokenSessionMaterial(request, this.auth)) {
      const { state, correlation } = this.flow(request);
      if (state.phase !== "mfa") throw new ApiTokenIntentError();
      const challenge = await readApiTokenMfaChallenge(request, this.auth);
      return json(this.present(await this.management.reviewMfa(state, correlation, challenge), state));
    }
    const actor = await resolveApiTokenSessionUser(request, this.auth);
    return withApiTokenFreshProof(async () => {
      const { state, correlation } = this.flow(request);
      if (state.phase === "mfa" || actor.userId !== state.expected.userId || actor.sessionId !== (state.finalSessionId ?? state.expected.initialSessionId)) throw new ApiTokenIntentError();
      return json(this.present(await this.management.review(state, correlation), state));
    });
  }); }
  /** The shared review URL is a purpose dispatcher (§4.7, decision 20): the
   *  reply's shape follows the signed flow, never a query or the page. */
  private present(row: ApiTokenIntentRecord | ApiTokenActionIntentRecord, state: ApiTokenFlowState) {
    if ("purpose" in row) {
      if (row.purpose !== "action" || row.actionRequestId !== state.expected.actionRequestId) throw new ApiTokenIntentError();
      return this.views.actionReview(row, state);
    }
    if (state.expected.actionRequestId !== undefined) throw new ApiTokenIntentError();
    return this.views.review(row, state);
  }
  cancel(request: Request, input: ApiTokenCancelInput) { return apiTokenHttpOperation(async () => {
    this.origin(request); const { state, correlation } = this.flow(request);
    if (input.intentId !== state.expected.intentId) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
    await this.management.cancel(state, correlation);
    // A delayed Cancel response must not erase a newer tab's shared cookies.
    // The committed terminal intent rejects retained proof independently.
    return json(undefined, 204);
  }); }
  create(request: Request, input: ApiTokenReviewInput & { intentId: string }) { return apiTokenHttpOperation(async () => {
    this.origin(request); const actor = await resolveApiTokenSessionUser(request, this.auth);
    const address = this.address(request);
    const { expected, correlation } = await withApiTokenFreshProof(async () => {
      const { state, correlation } = this.flow(request);
      // J/4.3: an approval flow can never drive a mint (§4.7).
      if (state.phase !== "verified" || !("attemptId" in state.expected) || state.expected.actionRequestId !== undefined || state.expected.userId !== actor.userId
        || state.finalSessionId !== actor.sessionId || input.intentId !== state.expected.intentId || input.expiresAt === undefined) throw new ApiTokenIntentError();
      return { expected: state.expected, correlation };
    }, () => this.management.recordCreateProofDenial(actor.userId));
    await this.budget.require("mint", { userId: actor.userId, sessionId: expected.initialSessionId }, address);
    return withApiTokenFreshProof(async () => {
      const result = await this.management.create({ ...actor, intentId: input.intentId,
        proof: { expected, correlation, selection: { name: input.name, scopes: input.scopes, expiresAt: new Date(input.expiresAt!) } } });
      // The service returns only after COMMIT. This is the only credential reveal.
      return json({ token: result.credential.reveal(), metadata: this.views.metadata(result.metadata) }, 201, this.cleared());
    });
  }); }
  /** Called before every auth wildcard/special handler. null preserves ordinary
   * auth. Marker is never sufficient without signed state and primary checks. */
  dispatchAuth(request: Request): Promise<Response | null> { return this.dispatch(request, false); }
  /** A closed single-hop endpoint. Canonicalize before the auth envelope so
   * ordinary OAuth audit attribution still sees /api/auth/callback/google. */
  relayGoogleCallback(request: Request) { return apiTokenHttpOperation(async () => {
    if (request.method !== "GET" || new URL(request.url).pathname !== API_TOKEN_GOOGLE_RELAY_PATH
      || request.headers.has(API_TOKEN_REAUTH_HEADER) || request.headers.has("x-filestor-google-account")) throw new ApiTokenIntentError();
    requireApiTokenSessionCredentials(request, this.auth);
    const url = new URL("/api/auth/callback/google", this.options.authOrigin); url.search = apiTokenRelayQuery(request);
    const canonical = new Request(url, { method: "GET", headers: request.headers });
    inheritSocketPeer(canonical, request);
    const response = await this.dispatch(canonical, true);
    if (!response) throw new ApiTokenIntentError(); return response;
  }); }
  private async dispatch(request: Request, relay: boolean): Promise<Response | null> {
    const path = new URL(request.url).pathname, marked = request.headers.has(API_TOKEN_REAUTH_HEADER);
    if (!marked && path !== "/api/auth/callback/google") return null;
    let callbackAttempt: string | null = null, primaryCallback = false;
    try {
      if (path === "/api/auth/callback/google") {
        const states = await apiTokenCallbackStates(request);
        // Probe each bounded value before deciding ordinary-vs-bound. Duplicate
        // state must not downgrade a known bound callback into ordinary auth.
        for (const state of states) if (state) {
          const hash = this.digest.hash("state", state);
          let bound = await this.management.boundOAuthAttempt(hash);
          if (bound) primaryCallback = true;
          if (!bound) {
            try { bound = this.crypto.identifyOAuthCallback(uniqueApiTokenCookie(request.headers.get("cookie"), API_TOKEN_FLOW_COOKIE), hash); }
            catch { /* No signed association: preserve unbound ordinary OAuth. */ }
          }
          if (bound) { callbackAttempt = bound; break; }
        }
        if (marked) throw new ApiTokenIntentError();
      }
      if (!marked && !callbackAttempt) { if (relay) throw new ApiTokenIntentError(); return null; }
      // Classification precedes method admission and all ordinary/special
      // callbacks. Never let Better Auth's POST normalization or a lingering
      // signup/invitation cookie reinterpret a known D5 attempt.
      if (callbackAttempt && request.method !== "GET") throw new ApiTokenIntentError();
      if (callbackAttempt) {
        requireApiTokenSessionCredentials(request, this.auth);
        if (request.headers.has("x-filestor-google-account")) throw new ApiTokenIntentError();
        const cookie = request.headers.get("cookie");
        const flow = optionalApiTokenCookie(cookie, API_TOKEN_FLOW_COOKIE), correlation = optionalApiTokenCookie(cookie, API_TOKEN_CORRELATION_COOKIE);
        if (!relay && primaryCallback && flow === undefined && correlation === undefined
          && new URL(this.options.origin).hostname !== new URL(this.options.authOrigin).hostname) {
          return apiTokenRelayRedirect(this.options.origin, apiTokenRelayQuery(request));
        }
      }
    } catch (error) { return apiTokenHttpError(error); }
    return this.authEnvelope(request, () => apiTokenHttpOperation(async () => {
      const { state, correlation } = this.flow(request);
      const actor = { userId: state.expected.userId, sessionId: state.expected.initialSessionId };
      let result: ApiTokenCompletionResult;
      if (callbackAttempt) {
        if (marked || request.headers.has("x-filestor-google-account") || request.method !== "GET" || state.phase !== "oauth" || !("attemptId" in state.expected)
          || state.expected.attemptId !== callbackAttempt) throw new ApiTokenIntentError();
        await this.budget.require("auth", actor, this.address(request));
        result = await this.completion.googleCallback(state.expected, correlation, request);
      } else {
        this.origin(request);
        if (request.headers.get(API_TOKEN_REAUTH_HEADER) !== "1" || request.method !== "POST") throw new ApiTokenIntentError();
        if (state.phase === "intent" && ["/api/auth/sign-in/email", "/api/auth/sign-in/username", "/api/auth/sign-in/social"].includes(path)) {
          const current = await resolveApiTokenSessionUser(request, this.auth);
          if (current.userId !== actor.userId || current.sessionId !== actor.sessionId) throw new ApiTokenIntentError();
          // The optional owned row selector is a header, never added to the
          // pinned Better Auth body/schema. It is admitted only on Google start.
          const googleAccountRowId = request.headers.get("x-filestor-google-account") ?? undefined;
          const factor = path.endsWith("/social") ? "google" : path.endsWith("/username") ? "username" : "email";
          if (googleAccountRowId !== undefined && (factor !== "google" || !googleAccountRowId || googleAccountRowId.length > 256)) throw new ApiTokenIntentError();
          await this.budget.require("auth", actor, this.address(request));
          result = await this.completion.firstFactor(state.expected, factor, correlation, request, { googleAccountRowId });
        } else if (state.phase === "mfa" && "attemptId" in state.expected
          && ["/api/auth/two-factor/verify-totp", "/api/auth/two-factor/verify-backup-code"].includes(path)) {
          if (request.headers.has("x-filestor-google-account")) throw new ApiTokenIntentError();
          await this.budget.require("auth", actor, this.address(request));
          result = await this.completion.mfa(state.expected, correlation, request);
        } else throw new ApiTokenIntentError();
      }
      const proof = result.proof;
      if (proof && !proof.proofExpiresAt) throw new ApiTokenIntentError();
      const next: ApiTokenFlowState = proof ? { expected: proof.expected, finalSessionId: proof.sessionId, phase: "verified",
        // Report the exact persisted completed-auth deadline, never a new five minutes.
        expiresAt: proof.proofExpiresAt!.getTime() }
        : { expected: result.ticket.expected, phase: result.ticket.provenance.phase === "oauth_ready" ? "oauth" : "mfa",
          // An admitted attempt owns its fixed deadline, independently of intent admission.
          expiresAt: result.ticket.pendingExpiresAt.getTime(),
          ...(result.ticket.provenance.phase === "oauth_ready" ? { oauthStateHash: result.ticket.provenance.oauthStateHash! } : {}) };
      const headers = new Headers(result.response.headers);
      headers.set("cache-control", "no-store"); headers.set("referrer-policy", "no-referrer");
      headers.append("set-cookie", this.flowCookie(next));
      return new Response(result.response.body, { status: result.response.status, headers });
    }));
  }
}
