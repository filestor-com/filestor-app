import { contextPreview } from "./api-token-issuance-policy.service";
import { API_TOKEN_INTENT_LIMITS } from "./api-token-intent-ports";
import type { ApiTokenIntentCryptoPort, ApiTokenAttemptExpectation, ApiTokenWindowLimits } from "./api-token-intent-ports";
import type { ApiTokenMintRequest, ApiTokenVerifiedMintUnitOfWork, ApiTokenTransactionPort, ApiTokenVerifiedMintSelection } from "./api-token-lifecycle-ports";
import type { ApiTokenActionApprovalInput, ApiTokenCompletionInput, ApiTokenIssuancePolicyPort, ApiTokenIssuanceTransactionPort, ApiTokenIssuanceUnitOfWork, ApiTokenLockedActionProof, ApiTokenLockedProof, ApiTokenValidatedCompletion } from "./api-token-issuance-ports";
import type { ApiTokenActionIntentRecord, ApiTokenIntentRecord } from "./api-token-intent-ports";
import type { ApiTokenActionRequestRecord } from "./api-token-action-proof-ports";
import { requireActionApprovalAuthority } from "./api-token-action-approval-policy.service";
import { ApiTokenActionRequestStateMachine as ActionState } from "./api-token-action-proof.service";
import { ApiTokenIntentError, ApiTokenIntentStateMachine as State, isIntentDate, isIntentHash, isIntentId } from "./api-token-intent.service";
import { ApiTokenError, prepareApiTokenSelection } from "./api-token.service";
import { isActiveBan } from "./identity-policy";

const isActionIntent = (intent: ApiTokenIntentRecord | ApiTokenActionIntentRecord): intent is ApiTokenActionIntentRecord =>
  "purpose" in intent && intent.purpose === "action";
const isActionProof = (proof: ApiTokenLockedProof | ApiTokenLockedActionProof): proof is ApiTokenLockedActionProof => "request" in proof;

/** Unwired D/4 authority. Auth dispatch and supported org restoration finish
 * outside these short primary transactions. No session-age heuristic, provider
 * I/O, nested mint UoW, or client-verification boolean establishes proof. */
export class ApiTokenIssuanceService implements ApiTokenVerifiedMintUnitOfWork {
  constructor(private readonly uow: ApiTokenIssuanceUnitOfWork, private readonly crypto: ApiTokenIntentCryptoPort,
    private readonly policy: ApiTokenIssuancePolicyPort, private readonly now = () => new Date(),
    private readonly limits: ApiTokenWindowLimits = API_TOKEN_INTENT_LIMITS) {}

  /** Validates the exact cookie-selected candidate before supported restoration;
   * intentionally does not write verified authority or return session material. */
  async inspect(input: ApiTokenCompletionInput): Promise<ApiTokenValidatedCompletion> {
    const frozen = this.snapshotCompletion(input);
    return this.uow.run(async ({ intents }) => {
      const proof = await this.locked(intents, frozen.expected, frozen.correlation, frozen.sessionId, false);
      this.checkCompletion(proof, frozen);
      return { expected: { ...frozen.expected }, sessionId: frozen.sessionId, organizationId: proof.intent.organizationId };
    });
  }

  async verify(input: ApiTokenCompletionInput): Promise<ApiTokenValidatedCompletion> {
    const frozen = this.snapshotCompletion(input);
    return this.uow.run(async ({ intents }) => {
      const proof = await this.locked(intents, frozen.expected, frozen.correlation, frozen.sessionId, false);
      this.checkCompletion(proof, frozen);
      if (proof.facts.session.activeOrganizationId !== proof.intent.organizationId) throw new ApiTokenIntentError();
      // Five minutes runs from observed completed auth, not from the later org
      // restoration or review/lock delay. D/3 persists this only after dispatch.
      const completedAt = proof.attempt.mfaRequired ? proof.provenance.challengeConsumedAt! : proof.attempt.firstFactorCompletedAt!;
      const next = State.transition(proof.attempt, { to: "verified", at: completedAt,
        finalSessionId: frozen.sessionId, challengeConsumedAt: proof.provenance.challengeConsumedAt }, this.limits);
      const at = this.time();
      if (!next.proofExpiresAt || at >= next.proofExpiresAt || !await intents.lockBinding({ ...frozen.expected, finalSessionId: frozen.sessionId }, at)
        || !await intents.compareAndSwapAttempt(frozen.expected, next, at)) throw new ApiTokenIntentError();
      return { expected: { ...frozen.expected, state: "verified", attemptVersion: next.version },
        sessionId: frozen.sessionId, organizationId: proof.intent.organizationId, proofExpiresAt: new Date(next.proofExpiresAt!) };
    });
  }

  /** B/2 receives only transaction-bound token methods and immutable persisted
   * selection; result/credential escapes only when the single UoW commits. */
  async runVerified<T>(request: ApiTokenMintRequest,
    work: (tokens: ApiTokenTransactionPort, selection: ApiTokenVerifiedMintSelection) => Promise<T>): Promise<T> {
    try {
      const supplied = request.proof;
      // J/4.3: an approval (purpose='action') flow can never mint.
      if (supplied?.expected?.actionRequestId !== undefined) throw new ApiTokenIntentError();
      if (!supplied || !supplied.expected || !supplied.selection || typeof supplied.correlation !== "string"
        || !Array.isArray(supplied.selection.scopes) || !isIntentDate(supplied.selection.expiresAt)
        || supplied.expected.intentId !== request.intentId || supplied.expected.userId !== request.userId
        || supplied.expected.state !== "verified") throw new ApiTokenIntentError();
      const expected = { ...supplied.expected }, correlation = supplied.correlation;
      const sessionId = request.sessionId;
      const selection = { name: supplied.selection.name, scopes: [...supplied.selection.scopes], expiresAt: new Date(supplied.selection.expiresAt) };
      return await this.uow.run(async ({ intents, tokens }) => {
        const proof = await this.locked(intents, expected, correlation, sessionId, true);
        if (isActionProof(proof)) throw new ApiTokenIntentError();
        let canonical;
        try { canonical = prepareApiTokenSelection(selection, this.time()); } catch { throw new ApiTokenIntentError(); }
        if (canonical.name !== selection.name || JSON.stringify(canonical.scopes) !== JSON.stringify(selection.scopes)
          || this.crypto.hashSelection(canonical, contextPreview(proof.facts)) !== proof.intent.requestHash || proof.facts.session.activeOrganizationId !== proof.intent.organizationId
          || proof.attempt.finalSessionId !== sessionId) throw new ApiTokenIntentError();
        const at = this.time();
        const next = State.transition(proof.attempt, { to: "consumed", at });
        if (!await intents.lockBinding({ ...expected, finalSessionId: sessionId }, at)
          || !await intents.compareAndSwapAttempt(expected, next, at)) throw new ApiTokenIntentError();
        return work(tokens, { userId: proof.intent.userId, organizationId: proof.intent.organizationId, memberId: proof.intent.memberId,
          name: proof.intent.name, scopes: Object.freeze([...proof.intent.scopes]), expiresAt: new Date(proof.intent.expiresAt) });
      });
    } catch (error) {
      if (error instanceof ApiTokenError) throw new ApiTokenError(error.code);
      if (error instanceof ApiTokenIntentError) throw new ApiTokenError("API_TOKEN_REAUTH_REQUIRED");
      throw new ApiTokenError("API_TOKEN_STORAGE_UNAVAILABLE");
    }
  }

  /** J/4.3 deliberate approval (§4.4, A.3): one primary transaction in the
   *  D/4 order, owner → security → org SHARE → member → sessions → intent →
   *  attempt, and the request locked last. It re-runs every verified-attempt
   *  check, consumes the attempt and moves the request `approving → approved`
   *  with the attempt's admission-time epoch and its completed-auth proof
   *  deadline (never extended by review, approval or lock waits). Any failure
   *  rolls both back. No token, grant or credential is produced here. */
  async approveAction(input: ApiTokenActionApprovalInput): Promise<ApiTokenActionRequestRecord> {
    const expected = input?.expected ? { ...input.expected } : undefined, correlation = input?.correlation, sessionId = input?.sessionId;
    if (!expected || typeof correlation !== "string" || typeof sessionId !== "string" || expected.state !== "verified"
      || !isIntentId(input.requestId) || expected.actionRequestId !== input.requestId) throw new ApiTokenIntentError();
    return this.uow.run(async ({ intents }) => {
      const proof = await this.locked(intents, expected, correlation, sessionId, true);
      if (!isActionProof(proof) || proof.facts.session.activeOrganizationId !== proof.intent.organizationId
        || proof.attempt.finalSessionId !== sessionId || !proof.attempt.proofExpiresAt) throw new ApiTokenIntentError();
      const at = this.time();
      const next = State.transition(proof.attempt, { to: "consumed", at });
      if (!await intents.lockBinding({ ...expected, finalSessionId: sessionId }, at)
        || !await intents.compareAndSwapAttempt(expected, next, at)) throw new ApiTokenIntentError();
      if (!intents.lockActionRequest || !intents.compareAndSwapActionRequest) throw new ApiTokenIntentError();
      const request = await intents.lockActionRequest(expected);
      // Time after the last lock wait: a proof or hard deadline that passed
      // while the request lock was awaited is seen as passed.
      const approvedAt = this.time();
      if (!request || request.id !== proof.request.id || request.state !== "approving" || request.actionDigest !== proof.intent.requestHash
        || request.tokenId !== proof.request.tokenId || !(approvedAt < request.hardExpiresAt) || !(approvedAt < proof.attempt.proofExpiresAt)) {
        throw new ApiTokenIntentError();
      }
      let approved;
      try {
        approved = ActionState.transition(request, { to: "approved", at: approvedAt, securityEpoch: proof.attempt.securityEpoch,
          proofExpiresAt: proof.attempt.proofExpiresAt });
      } catch { throw new ApiTokenIntentError(); }
      const saved = await intents.compareAndSwapActionRequest({ requestId: request.id, version: request.version, state: request.state }, approved);
      if (!saved) throw new ApiTokenIntentError();
      return saved;
    });
  }

  private async locked(repo: ApiTokenIssuanceTransactionPort, expected: ApiTokenAttemptExpectation, correlation: string,
    sessionId: string, verified: boolean): Promise<ApiTokenLockedProof | ApiTokenLockedActionProof> {
    if (!isIntentId(expected.attemptId) || !isIntentHash(expected.requestHash) || !sessionId || sessionId === expected.initialSessionId
      || (verified ? expected.state !== "verified" : !["first_factor_complete", "challenge_bound"].includes(expected.state))) throw new ApiTokenIntentError();
    const binding = { ...expected, finalSessionId: sessionId };
    if (!await repo.lockBinding(binding, this.time())) throw new ApiTokenIntentError();
    const at = this.time();
    if (!await repo.lockBinding(binding, at)) throw new ApiTokenIntentError();
    // J/4.3: the expectation selects the purpose; a mint expectation takes
    // D/1's unchanged mint lookup and selection-hash check.
    const action = expected.actionRequestId !== undefined;
    const intent: ApiTokenIntentRecord | ApiTokenActionIntentRecord | null = action ? await this.actionIntent(repo, expected) : await repo.findIntent(expected),
      attempt = await repo.findAttempt(expected);
    if (!intent || !attempt || !this.crypto.verifyCorrelation(correlation, intent.correlationHash)
      || isActionIntent(intent) !== action
      || attempt.securityEpoch !== await repo.lockedSecurityEpoch()
      || !isIntentDate(attempt.createdAt) || at < attempt.createdAt) throw new ApiTokenIntentError();
    const deadline = verified ? attempt.proofExpiresAt : attempt.pendingExpiresAt;
    if (!isIntentDate(deadline) || at >= deadline) throw new ApiTokenIntentError();
    const provenance = await repo.findProvenance(attempt.id), facts = await repo.issuanceFacts();
    if (!provenance || provenance.phase !== "complete" || provenance.candidateSessionId !== sessionId || !facts
      || (!isActionIntent(intent) && this.crypto.hashSelection(intent, contextPreview(facts)) !== intent.requestHash)
      || facts.user.id !== intent.userId || facts.member.id !== intent.memberId || facts.member.userId !== intent.userId
      || facts.member.organizationId !== intent.organizationId || facts.organization.id !== intent.organizationId
      || facts.user.mfaRequired !== attempt.mfaRequired || !isIntentDate(attempt.firstFactorCompletedAt)
      || attempt.firstFactorCompletedAt < attempt.createdAt || attempt.firstFactorCompletedAt > at || !isIntentId(attempt.invocationId)
      || !["email", "username", "google"].includes(attempt.firstFactor)
      || (facts.user.banExpires !== null && !isIntentDate(facts.user.banExpires)) || isActiveBan(facts.user, at)) throw new ApiTokenIntentError();
    const current = facts.session;
    if (current.id !== sessionId || current.userId !== intent.userId || current.impersonatedBy !== null
      || !isIntentDate(current.expiresAt) || current.expiresAt <= at || !isIntentDate(current.createdAt)
      || current.createdAt < attempt.createdAt || current.createdAt > at) throw new ApiTokenIntentError();
    if (attempt.firstFactor === "google" ? ![provenance.googleIdentityHash, provenance.oauthStateHash, provenance.oauthNonceHash, provenance.oauthPkceHash].every(isIntentHash)
      : [provenance.googleIdentityHash, provenance.oauthStateHash, provenance.oauthNonceHash, provenance.oauthPkceHash].some(value => value !== null)) throw new ApiTokenIntentError();
    if (attempt.mfaRequired) {
      if (!isIntentHash(attempt.challengeHash) || !isIntentDate(attempt.challengeBoundAt) || !isIntentDate(provenance.challengeConsumedAt)
        || provenance.challengeConsumedAt < attempt.challengeBoundAt || provenance.challengeConsumedAt > at
        || current.createdAt > provenance.challengeConsumedAt || !isIntentId(provenance.mfaInvocationId)
        || !["totp", "backup"].includes(provenance.factorMethod ?? "")
        || (verified && attempt.challengeConsumedAt?.getTime() !== provenance.challengeConsumedAt.getTime())) throw new ApiTokenIntentError();
    } else if (provenance.challengeConsumedAt !== null || provenance.factorMethod !== null || provenance.mfaInvocationId !== null
      || attempt.challengeHash !== null || attempt.challengeBoundAt !== null || attempt.challengeConsumedAt !== null
      || current.createdAt > attempt.firstFactorCompletedAt) throw new ApiTokenIntentError();
    const completed = attempt.mfaRequired ? provenance.challengeConsumedAt! : attempt.firstFactorCompletedAt;
    if (verified && (attempt.finalSessionId !== sessionId || attempt.authenticatedAt?.getTime() !== completed.getTime()
      || attempt.proofExpiresAt?.getTime() !== completed.getTime() + this.limits.proofMs)) throw new ApiTokenIntentError();
    if (!verified && (attempt.finalSessionId !== null || attempt.authenticatedAt !== null || attempt.proofExpiresAt !== null)) throw new ApiTokenIntentError();
    if (!isActionIntent(intent)) {
      this.policy.require(intent, facts, at);
      return { intent, attempt, provenance, facts };
    }
    // Action: the request digest must match and the request must be
    // `approving` before its hard deadline; admission is not rechecked once an
    // attempt was admitted. The action-approval policy replaces the issuance
    // policy (§4.4). Plain reads: the request lock is taken last, by approve.
    if (!repo.readActionRequest || !repo.actionTokenFacts) throw new ApiTokenIntentError();
    const request = await repo.readActionRequest(expected);
    const token = request ? await repo.actionTokenFacts({ userId: intent.userId, organizationId: intent.organizationId,
      memberId: intent.memberId, tokenId: request.tokenId }) : null;
    const bound = requireActionApprovalAuthority({ intent, request, token, facts, at });
    if (bound.state !== "approving" || !(at < bound.hardExpiresAt)) throw new ApiTokenIntentError();
    return { intent, attempt, provenance, facts, request: bound };
  }
  private async actionIntent(repo: ApiTokenIssuanceTransactionPort, expected: ApiTokenAttemptExpectation) {
    if (!repo.findActionIntent) throw new ApiTokenIntentError();
    const intent = await repo.findActionIntent(expected);
    return intent && intent.actionRequestId === expected.actionRequestId ? intent : null;
  }
  private checkCompletion(proof: ApiTokenLockedProof | ApiTokenLockedActionProof, input: ApiTokenCompletionInput) {
    if (!input.sessionToken || input.sessionToken !== proof.facts.session.token) throw new ApiTokenIntentError();
  }
  private snapshotCompletion(input: ApiTokenCompletionInput): ApiTokenCompletionInput {
    return { expected: { ...input.expected }, correlation: input.correlation, sessionId: input.sessionId, sessionToken: input.sessionToken };
  }
  private time() {
    const value = this.now();
    if (!isIntentDate(value)) throw new ApiTokenIntentError();
    return new Date(value);
  }
}
