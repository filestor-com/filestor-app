import { parsePlanMetadata } from "./organization-plan.service";
import { contextPreview } from "./api-token-issuance-policy.service";
import { API_TOKEN_INTENT_LIMITS, type ApiTokenWindowLimits } from "./api-token-intent-ports";
import type { ApiTokenManagementReadPort, ApiTokenAdmissionUnitOfWork, ApiTokenSessionActor, ApiTokenFlowState } from "./api-token-management-ports";
import type { ApiTokenActionIntentRecord, ApiTokenIntentCryptoPort, ApiTokenIntentRecord, ApiTokenIntentExpectation } from "./api-token-intent-ports";
import type { ApiTokenAdmissionTransactionPort } from "./api-token-management-ports";
import type { ApiTokenIssuancePolicyPort } from "./api-token-issuance-ports";
import { ApiTokenIntentStateMachine, ApiTokenIntentError } from "./api-token-intent.service";
import { prepareApiTokenSelection, ApiTokenError, type ApiTokenService, type ApiTokenMintService } from "./api-token.service";
import type { ApiTokenListCursor, ApiTokenMintRequest } from "./api-token-lifecycle-ports";
import type { SecurityAuditService } from "./security-audit.service";
import type { AccountSecurityAuditEvent } from "./security-audit-ports";
import { isActiveBan } from "./identity-policy";
import type { AuthProvenanceDigestPort } from "./api-token-auth-provenance-ports";
import { API_TOKEN_LIMITS } from "../../shared/src/api-tokens";
const expected = (intent: ApiTokenIntentRecord): ApiTokenIntentExpectation => ({ userId: intent.userId, organizationId: intent.organizationId,
  memberId: intent.memberId, initialSessionId: intent.initialSessionId, intentId: intent.id, intentVersion: intent.version, requestHash: intent.requestHash });
/** Owns admission policy. No HTTP objects or caller-supplied proof. D/3 creates
 * attempts and D/4 alone promotes verified and consumes mint authority. */
export class ApiTokenManagementService {
  constructor(private readonly reads: ApiTokenManagementReadPort, private readonly uow: ApiTokenAdmissionUnitOfWork,
    private readonly crypto: ApiTokenIntentCryptoPort, private readonly digest: AuthProvenanceDigestPort, private readonly policy: ApiTokenIssuancePolicyPort,
    private readonly lifecycle: { tokens: ApiTokenService; mint: ApiTokenMintService; audit: Pick<SecurityAuditService, "bindAccount"> },
    private readonly now = () => new Date(), private readonly limits: ApiTokenWindowLimits = API_TOKEN_INTENT_LIMITS) {}
  async contextMode(userId: string, organizationId: string) {
    const facts = await this.reads.contextFacts(userId, organizationId);
    if (!facts) throw new ApiTokenIntentError();
    return parsePlanMetadata(facts.metadata) === "individual" ? null : facts.mode ?? "optional";
  }
  list(userId: string, options: { limit?: number; after?: ApiTokenListCursor }) { return this.lifecycle.tokens.listOwned(userId, options); }
  private emit(userId: string, event: AccountSecurityAuditEvent) {
    try { void this.lifecycle.audit.bindAccount({ userId, principal: { kind: "session" } })(event).catch(() => {}); } catch { /* best effort */ }
  }
  private failed(userId: string, action: "api_token.create" | "api_token.rename" | "api_token.revoke", error: unknown) {
    const code = error instanceof ApiTokenError ? error.code : "API_TOKEN_STORAGE_UNAVAILABLE";
    this.emit(userId, { action, outcome: code === "API_TOKEN_STORAGE_UNAVAILABLE" ? "failed" : "denied",
      reason: code === "API_TOKEN_INVALID_INPUT" ? "invalid_input" : code === "API_TOKEN_NOT_FOUND" ? "not_found" : code === "API_TOKEN_REAUTH_REQUIRED" ? "reauth_required" : "unavailable" });
  }
  async rename(userId: string, id: string, name: string) {
    try { const result = await this.lifecycle.tokens.renameOwned(userId, id, name);
      this.emit(userId, { action: "api_token.rename", outcome: "success", tokenId: result.id }); return result;
    } catch (error) { this.failed(userId, "api_token.rename", error); throw error; }
  }
  async revoke(userId: string, id: string) {
    try { const result = await this.lifecycle.tokens.revokeOwned(userId, id);
      this.emit(userId, { action: "api_token.revoke", outcome: "success", tokenId: result.id }); return result;
    } catch (error) { this.failed(userId, "api_token.revoke", error); throw error; }
  }
  async create(request: ApiTokenMintRequest) {
    try { const result = await this.lifecycle.mint.createFromVerifiedIntent(request);
      this.emit(request.userId, { action: "api_token.create", outcome: "success", tokenId: result.metadata.id, scopes: result.metadata.scopes, expiresAt: result.metadata.expiresAt }); return result;
    } catch (error) { this.failed(request.userId, "api_token.create", error); throw error; }
  }
  /** The caller must already have resolved a live session actor. No request,
   * selection, proof, session identifier or underlying error enters this sink. */
  recordCreateProofDenial(userId: string): void {
    this.emit(userId, { action: "api_token.create", outcome: "denied", reason: "reauth_required" });
  }
  async start(actor: ApiTokenSessionActor, input: { organizationId: string; name: unknown; scopes: unknown; expiresAt?: Date }) {
    const observed = this.now(), selected = prepareApiTokenSelection(input, observed);
    this.requireIntentLifetime(selected.expiresAt, observed);
    const memberId = await this.reads.memberId(actor.userId, input.organizationId);
    if (!memberId) throw new ApiTokenIntentError();
    const binding = { userId: actor.userId, organizationId: input.organizationId, memberId, initialSessionId: actor.sessionId };
    const correlation = this.crypto.generateCorrelation();
    const intent = await this.uow.run(async ({ intents }) => {
      if (!await intents.lockBinding(binding, this.now())) throw new ApiTokenIntentError();
      const at = this.now();
      if (!await intents.lockBinding(binding, at)) throw new ApiTokenIntentError();
      const facts = await intents.admissionFacts();
      if (!facts || facts.user.id !== actor.userId || facts.member.id !== memberId || facts.member.userId !== actor.userId
        || facts.member.organizationId !== input.organizationId || facts.organization.id !== input.organizationId
        || facts.session.id !== actor.sessionId || facts.session.userId !== actor.userId || facts.session.impersonatedBy !== null
        || facts.session.expiresAt <= at || isActiveBan(facts.user, at)) throw new ApiTokenIntentError();
      this.requireIntentLifetime(selected.expiresAt, at);
      this.policy.require(selected, facts, at);
      const row = ApiTokenIntentStateMachine.pendingIntent({ ...binding, ...selected, context: contextPreview(facts), id: this.crypto.generateId(),
        correlationHash: this.crypto.hashCorrelation(correlation.reveal())! }, at, this.crypto, this.limits);
      await intents.replaceIntent(row); return row;
    });
    return { intent, correlation, state: { expected: expected(intent), phase: "intent" as const, expiresAt: intent.pendingExpiresAt.getTime() } };
  }
  private requireIntentLifetime(expiresAt: Date, at: Date) {
    if (expiresAt.getTime() - at.getTime() < API_TOKEN_LIMITS.minimumIntentLifetimeMs) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  }
  async review(flow: ApiTokenFlowState, correlation: string) {
    return this.uow.run(async ({ intents }) => {
      if (!await intents.lockBinding(flow.expected, this.now())) throw new ApiTokenIntentError();
      const row = await this.flowIntent(intents, flow.expected);
      if (!row || !this.crypto.verifyCorrelation(correlation, row.correlationHash) || this.now().getTime() >= flow.expiresAt) throw new ApiTokenIntentError();
      if ("attemptId" in flow.expected && !await intents.findAttempt(flow.expected)) throw new ApiTokenIntentError();
      return row;
    });
  }
  /** The admitted attempt owns its lifetime after intent admission closes.
   * A signed challenge admits only this read. No factor dispatch, proof
   * transition, session substitution, challenge consume/rearm or mint. */
  async reviewMfa(flow: ApiTokenFlowState, correlation: string, challenge: string) {
    if (flow.phase !== "mfa" || !("attemptId" in flow.expected) || flow.expected.state !== "challenge_bound"
      || flow.finalSessionId !== undefined || !/^2fa-[A-Za-z0-9_-]{20}$/.test(challenge)) throw new ApiTokenIntentError();
    const expected = flow.expected;
    return this.uow.run(async ({ intents }) => {
      if (!await intents.lockBinding(expected, this.now())) throw new ApiTokenIntentError();
      const at = this.now();
      if (!await intents.lockBinding(expected, at)) throw new ApiTokenIntentError();
      const row = await this.flowIntent(intents, expected), attempt = await intents.findAttempt(expected);
      const facts = await intents.admissionFacts();
      if (!row || !attempt || !facts || !this.crypto.verifyCorrelation(correlation, row.correlationHash)
        || at.getTime() >= flow.expiresAt || at < row.createdAt
        || !attempt.mfaRequired || attempt.challengeConsumedAt !== null || attempt.finalSessionId !== null
        || at < attempt.createdAt || at >= attempt.pendingExpiresAt || attempt.securityEpoch !== await intents.lockedSecurityEpoch()
        || attempt.challengeHash !== this.digest.hash("challenge", challenge)
        || facts.user.id !== expected.userId || !facts.user.mfaRequired || isActiveBan(facts.user, at)
        || (facts.user.banExpires !== null && !Number.isFinite(facts.user.banExpires.getTime()))
        || facts.member.id !== expected.memberId || facts.member.userId !== expected.userId
        || facts.member.organizationId !== expected.organizationId || facts.organization.id !== expected.organizationId
        || facts.session.id !== expected.initialSessionId || facts.session.userId !== expected.userId
        || facts.session.impersonatedBy !== null || !(facts.session.expiresAt > at)) throw new ApiTokenIntentError();
      const provenance = await intents.findProvenance(attempt.id);
      if (!provenance || provenance.phase !== "mfa_ready" || provenance.mfaInvocationId !== null
        || provenance.challengeConsumedAt !== null || provenance.candidateSessionId !== null) throw new ApiTokenIntentError();
      const pending = await intents.pendingMfaChallenge(challenge);
      const completedAt = this.now();
      if (!pending || pending.userId !== expected.userId || !(pending.expiresAt > completedAt)
        || completedAt.getTime() >= flow.expiresAt
        || completedAt >= attempt.pendingExpiresAt || !(facts.session.expiresAt > completedAt)) throw new ApiTokenIntentError();
      return row;
    });
  }
  async cancel(flow: ApiTokenFlowState, correlation: string): Promise<void> {
    await this.uow.run(async ({ intents }) => {
      if (!await intents.lockBinding(flow.expected, this.now())) throw new ApiTokenIntentError();
      const row = await intents.findIntent(flow.expected);
      if (!row || !this.crypto.verifyCorrelation(correlation, row.correlationHash)) throw new ApiTokenIntentError();
      if (!await intents.terminateIntent(flow.expected, "canceled", this.now())) throw new ApiTokenIntentError();
    });
  }
  boundOAuthAttempt(stateHash: string) { return this.reads.boundOAuthAttempt(stateHash); }
  /** J/4.3 progress reads serve both purposes; the signed expectation selects
   *  which (§4.7). A mint flow keeps D/1's unchanged mint lookup. */
  private async flowIntent(intents: ApiTokenAdmissionTransactionPort, expected: ApiTokenIntentExpectation): Promise<ApiTokenIntentRecord | ApiTokenActionIntentRecord | null> {
    if (expected.actionRequestId === undefined) return intents.findIntent(expected);
    if (!intents.findActionIntent) throw new ApiTokenIntentError();
    const row = await intents.findActionIntent(expected);
    return row && row.actionRequestId === expected.actionRequestId ? row : null;
  }
}
