import { API_TOKEN_INTENT_LIMITS, type ApiTokenWindowLimits } from "./api-token-intent-ports";
import type { ApiTokenAttemptExpectation, ApiTokenAttemptRecord, ApiTokenFirstFactor, ApiTokenIntentCryptoPort, ApiTokenIntentExpectation } from "./api-token-intent-ports";
import type { AuthProvenanceDigestPort, AuthProvenanceSelection, AuthProvenanceRecord, AuthProvenanceTicket, AuthProvenanceTransactionPort, AuthProvenanceUnitOfWork } from "./api-token-auth-provenance-ports";
import { ApiTokenIntentError, ApiTokenIntentStateMachine as State, isIntentHash } from "./api-token-intent.service";
import type { ApiTokenActionIntentRecord, ApiTokenIntentRecord } from "./api-token-intent-ports";
import { ApiTokenActionRequestStateMachine } from "./api-token-action-proof.service";

/** Unwired D/3. Only the auth protocol adapter supplies observed events. No
 * verified/consumed transition, final response/session validation or mint. */
export class ApiTokenAuthProvenanceService {
  constructor(private readonly uow: AuthProvenanceUnitOfWork, private readonly crypto: ApiTokenIntentCryptoPort,
    readonly digest: AuthProvenanceDigestPort, private readonly now = () => new Date(),
    private readonly limits: ApiTokenWindowLimits = API_TOKEN_INTENT_LIMITS) {}

  async start(expected: ApiTokenIntentExpectation, factor: ApiTokenFirstFactor, correlation: string, selection: AuthProvenanceSelection = {}): Promise<AuthProvenanceTicket> {
    if (selection.googleAccountRowId !== undefined && (factor !== "google" || typeof selection.googleAccountRowId !== "string"
      || !selection.googleAccountRowId || selection.googleAccountRowId.length > 256)) throw new ApiTokenIntentError();
    return this.uow.run(async ({ intents: repo }) => {
      if (!await repo.lockBinding(expected, this.now())) throw new ApiTokenIntentError();
      // A contended owner lock may outlive the original admission deadline.
      // Recheck with post-lock time, under the same already-reserved binding.
      const at = this.now();
      if (!await repo.lockBinding(expected, at)) throw new ApiTokenIntentError();
      const parent = await this.parent(repo, expected);
      if (!parent || !this.crypto.verifyCorrelation(correlation, parent.correlationHash)) throw new ApiTokenIntentError();
      const identity = await repo.authIdentity(expected.userId, selection.googleAccountRowId);
      if (!identity || (factor === "google" ? !identity.googleAccountId : !identity.hasCredential)) throw new ApiTokenIntentError();
      const row = State.pendingAttempt(parent, { id: this.crypto.generateId(), invocationId: this.crypto.generateId(), firstFactor: factor,
        securityEpoch: await repo.lockedSecurityEpoch(), mfaRequired: identity.mfaRequired }, at, this.limits);
      const updated = expected.actionRequestId === undefined ? await repo.admitAttempt(expected, row) : await this.admitActionAttempt(repo, expected, row);
      if (!updated) throw new ApiTokenIntentError();
      const provenance: AuthProvenanceRecord = { attemptId: row.id, phase: "first_claimed", version: 0,
        googleIdentityHash: factor === "google" ? this.digest.hash("identity", identity.googleAccountId!) : null,
        oauthStateHash: null, oauthNonceHash: null, oauthPkceHash: null, mfaInvocationId: null,
        candidateSessionId: null, challengeConsumedAt: null, factorMethod: null };
      await repo.insertProvenance(provenance);
      // J/4.3 (A.2): purpose='action' only, in this same transaction and with
      // the request locked last. A failure throws and rolls the attempt back.
      if (expected.actionRequestId !== undefined) await this.admitActionRequest(repo, expected, updated as ApiTokenActionIntentRecord);
      return this.ticket({ ...expected, intentVersion: updated.version }, row, provenance);
    });
  }

  async bindOAuth(ticket: AuthProvenanceTicket, correlation: string, hashes: { state: string; nonce: string; pkce: string }): Promise<AuthProvenanceTicket> {
    return this.update(ticket.expected, correlation, "first_claimed", async (_repo, row, provenance) => {
      if (row.firstFactor !== "google" || row.state !== "pending" || !Object.values(hashes).every(isIntentHash)) throw new ApiTokenIntentError();
      return { row, provenance: { ...provenance, phase: "oauth_ready", oauthStateHash: hashes.state, oauthNonceHash: hashes.nonce, oauthPkceHash: hashes.pkce } };
    });
  }

  async claimGoogle(expected: ApiTokenAttemptExpectation, correlation: string, stateHash: string): Promise<AuthProvenanceTicket> {
    return this.update(expected, correlation, "oauth_ready", async (_repo, row, provenance) => {
      if (row.firstFactor !== "google" || row.state !== "pending" || provenance.oauthStateHash !== stateHash) throw new ApiTokenIntentError();
      return { row, provenance: { ...provenance, phase: "oauth_claimed" } };
    });
  }

  async firstFactor(ticket: AuthProvenanceTicket, correlation: string, evidence: { userId: string; challengeHash: string | null; candidateSessionId: string | null }): Promise<AuthProvenanceTicket> {
    return this.update(ticket.expected, correlation, ticket.firstFactor === "google" ? "oauth_claimed" : "first_claimed", async (repo, row, provenance, at) => {
      if (row.state !== "pending" || evidence.userId !== row.userId
        || (row.mfaRequired ? !isIntentHash(evidence.challengeHash) || evidence.candidateSessionId !== null : evidence.challengeHash !== null || !evidence.candidateSessionId)) throw new ApiTokenIntentError();
      let next = State.transition(row, { to: "first_factor_complete", at, firstFactor: row.firstFactor, invocationId: row.invocationId });
      next = await this.advance(repo, ticket.expected, next, at);
      if (row.mfaRequired) {
        next = await this.advance(repo, { ...ticket.expected, state: next.state, attemptVersion: next.version },
          State.transition(next, { to: "challenge_bound", at, challengeHash: evidence.challengeHash! }), at);
      }
      return { row: next, provenance: { ...provenance, phase: row.mfaRequired ? "mfa_ready" : "complete", candidateSessionId: evidence.candidateSessionId } };
    }, evidence.candidateSessionId ?? undefined);
  }

  async claimMfa(expected: ApiTokenAttemptExpectation, correlation: string, challengeHash: string): Promise<AuthProvenanceTicket> {
    return this.update(expected, correlation, "mfa_ready", async (_repo, row, provenance) => {
      if (!row.mfaRequired || row.state !== "challenge_bound" || row.challengeHash !== challengeHash) throw new ApiTokenIntentError();
      return { row, provenance: { ...provenance, phase: "mfa_claimed", mfaInvocationId: this.crypto.generateId() } };
    });
  }

  async factorConsumed(ticket: AuthProvenanceTicket, correlation: string, evidence: { userId: string; challengeHash: string; candidateSessionId: string; method: "totp" | "backup" }): Promise<AuthProvenanceTicket> {
    return this.update(ticket.expected, correlation, "mfa_claimed", async (_repo, row, provenance, at) => {
      if (row.state !== "challenge_bound" || !row.mfaRequired || row.userId !== evidence.userId || row.challengeHash !== evidence.challengeHash
        || ticket.provenance.mfaInvocationId !== provenance.mfaInvocationId || !evidence.candidateSessionId
        || evidence.candidateSessionId === row.initialSessionId) throw new ApiTokenIntentError();
      return { row, provenance: { ...provenance, phase: "complete", candidateSessionId: evidence.candidateSessionId,
        challengeConsumedAt: at, factorMethod: evidence.method } };
    }, evidence.candidateSessionId);
  }

  private async update(expected: ApiTokenAttemptExpectation, correlation: string, phase: AuthProvenanceRecord["phase"],
    work: (repo: AuthProvenanceTransactionPort, row: ApiTokenAttemptRecord, provenance: AuthProvenanceRecord, at: Date) => Promise<{ row: ApiTokenAttemptRecord; provenance: AuthProvenanceRecord }>, candidateSessionId?: string): Promise<AuthProvenanceTicket> {
    return this.uow.run(async ({ intents: repo }) => {
      const binding = { ...expected, finalSessionId: candidateSessionId };
      if (!await repo.lockBinding(binding, this.now())) throw new ApiTokenIntentError();
      const at = this.now();
      if (!await repo.lockBinding(binding, at)) throw new ApiTokenIntentError();
      const parent = await this.parent(repo, expected);
      const row = await repo.findAttempt(expected);
      if (!parent || !row || !this.crypto.verifyCorrelation(correlation, parent.correlationHash)
        || row.securityEpoch !== await repo.lockedSecurityEpoch() || at < row.createdAt || at >= row.pendingExpiresAt) throw new ApiTokenIntentError();
      const previous = await repo.findProvenance(row.id);
      if (!previous || previous.phase !== phase) throw new ApiTokenIntentError();
      const next = await work(repo, row, previous, at);
      next.provenance.version = previous.version + 1;
      if (!await repo.saveProvenance(previous, next.provenance)) throw new ApiTokenIntentError();
      return this.ticket(expected, next.row, next.provenance);
    });
  }
  /** The bound intent of either purpose; the expectation selects which. A
   *  mint expectation uses D/1's unchanged mint lookup. */
  private async parent(repo: AuthProvenanceTransactionPort, expected: ApiTokenIntentExpectation): Promise<ApiTokenIntentRecord | ApiTokenActionIntentRecord | null> {
    if (expected.actionRequestId === undefined) return repo.findIntent(expected);
    if (!repo.findActionIntent) throw new ApiTokenIntentError();
    const parent = await repo.findActionIntent(expected);
    return parent && parent.actionRequestId === expected.actionRequestId ? parent : null;
  }
  private async admitActionAttempt(repo: AuthProvenanceTransactionPort, expected: ApiTokenIntentExpectation, row: ApiTokenAttemptRecord) {
    if (!repo.admitActionAttempt) throw new ApiTokenIntentError();
    return repo.admitActionAttempt(expected, row);
  }
  /** A.2: lock the bound request after the attempt and provenance rows,
   *  require the intent's request, digest, a `pending` or `approving` state
   *  and the post-lock time before the admission deadline, then CAS it to
   *  `approving` (setting `approving_at` once). While admission is open an
   *  `approving` request always admits a new attempt (§4.3). */
  private async admitActionRequest(repo: AuthProvenanceTransactionPort, expected: ApiTokenIntentExpectation, intent: ApiTokenActionIntentRecord) {
    if (!repo.lockActionRequest || !repo.compareAndSwapActionRequest) throw new ApiTokenIntentError();
    const request = await repo.lockActionRequest(expected);
    const at = this.now();
    if (!request || request.id !== intent.actionRequestId || request.id !== expected.actionRequestId || request.userId !== intent.userId
      || request.organizationId !== intent.organizationId || request.memberId !== intent.memberId || request.actionDigest !== intent.requestHash
      || (request.state !== "pending" && request.state !== "approving") || !(at < request.admissionExpiresAt) || !(at < request.hardExpiresAt)) {
      throw new ApiTokenIntentError();
    }
    let next;
    try { next = ApiTokenActionRequestStateMachine.transition(request, { to: "approving", at }); }
    catch { throw new ApiTokenIntentError(); }
    if (!await repo.compareAndSwapActionRequest({ requestId: request.id, version: request.version, state: request.state }, next)) throw new ApiTokenIntentError();
  }
  private async advance(repo: AuthProvenanceTransactionPort, expected: ApiTokenAttemptExpectation, row: ApiTokenAttemptRecord, at: Date) {
    const saved = await repo.compareAndSwapAttempt(expected, row, at);
    if (!saved) throw new ApiTokenIntentError();
    return saved;
  }
  private ticket(expected: ApiTokenIntentExpectation, row: ApiTokenAttemptRecord, provenance: AuthProvenanceRecord): AuthProvenanceTicket {
    return { expected: { ...expected, attemptId: row.id, attemptVersion: row.version, state: row.state }, invocationId: row.invocationId,
      firstFactor: row.firstFactor, pendingExpiresAt: new Date(row.pendingExpiresAt), mfaRequired: row.mfaRequired, provenance };
  }
}
