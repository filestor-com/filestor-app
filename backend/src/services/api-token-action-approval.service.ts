import { requireActionApprovalAuthority } from "./api-token-action-approval-policy.service";
import { API_TOKEN_ACTION_DESCRIPTORS } from "./api-token-action-descriptors";
import type {
  ApiTokenActionApprovalReadPort, ApiTokenActionApprovalView, ApiTokenActionRequestRecord, ApiTokenActionRequestState,
} from "./api-token-action-proof-ports";
import {
  ApiTokenActionProofError, ApiTokenActionRequestStateMachine as ActionState, isActionRequestOpen, type ApiTokenActionProofService,
} from "./api-token-action-proof.service";
import type { ApiTokenActionIntentRecord, ApiTokenAttemptExpectation, ApiTokenIntentCryptoPort, ApiTokenIntentExpectation } from "./api-token-intent-ports";
import { ApiTokenIntentError, ApiTokenIntentStateMachine, isIntentDate, isIntentId } from "./api-token-intent.service";
import type { ApiTokenIssuanceService } from "./api-token-issuance.service";
import type { ApiTokenAdmissionUnitOfWork, ApiTokenFlowState, ApiTokenSessionActor } from "./api-token-management-ports";
import type { SecurityAuditService } from "./security-audit.service";
import type { AccountSecurityAuditEvent } from "./security-audit-ports";
import { isActiveBan } from "./identity-policy";

/** One request as the approving human sees it, with its effective state. */
export interface ApiTokenActionApprovalItem extends ApiTokenActionApprovalView {
  readonly state: ApiTokenActionRequestState;
  readonly selfDestructive: boolean;
}
export interface ApiTokenActionApprovalStart {
  readonly intent: ApiTokenActionIntentRecord;
  readonly correlation: { reveal(): string };
  readonly state: ApiTokenFlowState;
}

/** Bounded list (the per-user open cap is 10; stale rows can add a few). */
const LIST_LIMIT = 50;
const SELF_DESTRUCTIVE = new Map(API_TOKEN_ACTION_DESCRIPTORS.map(descriptor => [descriptor.operationId, descriptor.selfDestructive]));

/** J/4.3 browser approval use cases (§4.4, §5.4). Session-only: the HTTP
 *  adapter resolves a live, non-impersonated session actor and enforces
 *  Origin before any call. Approval reuses D/1–D/4: the D/1 approval intent is
 *  created here, D/3 admission and D/4 completion run through the unchanged
 *  D/5 dispatch, and the deliberate approve is D/4's `approveAction`. Denial
 *  narrows authority, so it needs no reauthentication. Account audit only. */
export class ApiTokenActionApprovalService {
  constructor(
    private readonly admission: ApiTokenAdmissionUnitOfWork,
    private readonly crypto: ApiTokenIntentCryptoPort,
    private readonly issuance: Pick<ApiTokenIssuanceService, "approveAction">,
    private readonly proofs: Pick<ApiTokenActionProofService, "deny">,
    private readonly reads: ApiTokenActionApprovalReadPort,
    private readonly audit: Pick<SecurityAuditService, "bindAccount">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** `POST .../:id/reauth` (§4.4): creates the D/1 `purpose = 'action'`
   *  intent for a `pending` or `approving` request whose admission deadline is
   *  open, and changes no request state. Lock order: D/5 start's reservation
   *  (owner → security → org SHARE → member → initial session), then the
   *  session's prior intent and attempts, then the request last, then the
   *  insert. One active intent per session: this supersedes an in-progress
   *  mint in the same session, and a later mint supersedes it. */
  async start(actor: ApiTokenSessionActor, requestId: string): Promise<ApiTokenActionApprovalStart> {
    if (!isIntentId(requestId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
    const found = await this.safeRead(() => this.reads.find(actor.userId, requestId));
    if (!found) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
    const request = found.request;
    if (!isActionRequestOpen(request.state)) throw new ApiTokenActionProofError("ACTION_PROOF_CLOSED");
    const binding = { userId: actor.userId, organizationId: request.organizationId, memberId: request.memberId, initialSessionId: actor.sessionId };
    const correlation = this.crypto.generateCorrelation();
    const intent = await this.admission.run(async ({ intents }) => {
      if (!await intents.lockBinding(binding, this.time())) throw new ApiTokenIntentError();
      const at = this.time();
      if (!await intents.lockBinding(binding, at)) throw new ApiTokenIntentError();
      const facts = await intents.admissionFacts();
      if (!facts || facts.user.id !== actor.userId || facts.member.id !== binding.memberId || facts.member.userId !== actor.userId
        || facts.member.organizationId !== binding.organizationId || facts.organization.id !== binding.organizationId
        || facts.session.id !== actor.sessionId || facts.session.userId !== actor.userId || facts.session.impersonatedBy !== null
        || facts.session.expiresAt <= at || isActiveBan(facts.user, at)) throw new ApiTokenIntentError();
      if (!(at < request.admissionExpiresAt) || !intents.actionTokenFacts || !intents.replaceActionIntent) throw new ApiTokenActionProofError("ACTION_PROOF_CLOSED");
      const row = ApiTokenIntentStateMachine.pendingActionIntent({ ...binding, id: this.crypto.generateId(),
        correlationHash: this.crypto.hashCorrelation(correlation.reveal())!, actionRequestId: request.id, actionDigest: request.actionDigest },
      request.admissionExpiresAt, at);
      // The same action-approval policy D/4 applies, before any write.
      requireActionApprovalAuthority({ intent: row, request, token: await intents.actionTokenFacts({ ...binding, tokenId: request.tokenId }), facts, at });
      const locked = await intents.replaceActionIntent(row);
      const checked = this.time();
      if (!locked || locked.id !== request.id || locked.tokenId !== request.tokenId || locked.actionDigest !== row.requestHash) throw new ApiTokenIntentError();
      // Under the request lock: still open for admission. A dead or closed
      // request rolls the supersession and the insert back.
      if ((locked.state !== "pending" && locked.state !== "approving") || !(checked < locked.admissionExpiresAt)
        || !(checked < locked.hardExpiresAt)) throw new ApiTokenActionProofError("ACTION_PROOF_CLOSED");
      return row;
    });
    const expected: ApiTokenIntentExpectation = { userId: intent.userId, organizationId: intent.organizationId, memberId: intent.memberId,
      initialSessionId: intent.initialSessionId, intentId: intent.id, intentVersion: intent.version, requestHash: intent.requestHash,
      actionRequestId: intent.actionRequestId };
    return { intent, correlation, state: { expected, phase: "intent", expiresAt: intent.pendingExpiresAt.getTime() } };
  }

  /** `POST .../:id/approve` (§4.4): the deliberate final step. The HTTP
   *  adapter has matched the signed verified flow to the session actor, its
   *  final session and this request; D/4 re-checks everything under locks. */
  async approve(actor: ApiTokenSessionActor, requestId: string, expected: ApiTokenAttemptExpectation, correlation: string): Promise<ApiTokenActionRequestRecord> {
    const approved = await this.issuance.approveAction({ expected, correlation, sessionId: actor.sessionId, requestId });
    this.emit(actor.userId, { action: "api_token.action_proof.approve", outcome: "success", tokenId: approved.tokenId,
      operationId: approved.operationId, actionRequestId: approved.id });
    return approved;
  }

  /** A refused approval of the user's own request is recorded in the
   *  account log (naming its token, operation and request). An unknown or
   *  foreign reference has no request to name and records nothing. */
  recordApproveDenial(userId: string, requestId: string): void {
    if (!isIntentId(requestId)) return;
    void this.reads.find(userId, requestId).then(found => {
      if (found) this.emit(userId, { action: "api_token.action_proof.approve", outcome: "denied", reason: "reauth_required",
        tokenId: found.request.tokenId, operationId: found.request.operationId, actionRequestId: found.request.id });
    }).catch(() => {});
  }

  /** `POST .../:id/deny` (§5.4): moves an open request to `denied`; with
   *  `revokeToken` also revokes the requesting token in the same owner-locked
   *  transaction. Repeating it is idempotent and reports the current state. */
  async deny(actor: ApiTokenSessionActor, requestId: string, revokeToken: boolean) {
    const result = await this.proofs.deny(actor.userId, requestId, { revokeToken });
    if (result.changed) this.emit(actor.userId, { action: "api_token.action_proof.deny", outcome: "success", tokenId: result.request.tokenId,
      operationId: result.request.operationId, actionRequestId: result.request.id });
    if (result.revoked) this.emit(actor.userId, { action: "api_token.revoke", outcome: "success", tokenId: result.request.tokenId });
    return result;
  }

  /** `GET /api/account/action-proofs` (§5.4): the user's effectively open
   *  requests across every token and workspace; no member or billing gate. */
  async list(userId: string): Promise<ApiTokenActionApprovalItem[]> {
    return this.safeRead(async () => {
      const at = this.time(), items: ApiTokenActionApprovalItem[] = [];
      for (const view of await this.reads.listOpen(userId, LIST_LIMIT)) {
        const item = await this.item(view, at);
        if (isActionRequestOpen(item.state)) items.push(item);
      }
      return items;
    });
  }

  /** `GET /api/account/action-proofs/:id`: one of the user's requests in any
   *  retained state; a foreign or unknown ID is not found. */
  async get(userId: string, requestId: string): Promise<ApiTokenActionApprovalItem> {
    if (!isIntentId(requestId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
    const found = await this.safeRead(async () => {
      const view = await this.reads.find(userId, requestId);
      return view && this.item(view, this.time());
    });
    if (!found) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
    return found;
  }

  private async item(view: ApiTokenActionApprovalView, at: Date): Promise<ApiTokenActionApprovalItem> {
    const live = ActionState.needsAttemptCheck(view.request, at) ? await this.reads.hasLiveAttempt(view.request, at) : undefined;
    // An operation without a reviewed descriptor is shown as self-destructive.
    return { ...view, state: ActionState.effective(view.request, at, live), selfDestructive: SELF_DESTRUCTIVE.get(view.request.operationId) ?? true };
  }
  private emit(userId: string, event: AccountSecurityAuditEvent) {
    try { void this.audit.bindAccount({ userId, principal: { kind: "session" } })(event).catch(() => {}); } catch { /* best effort */ }
  }
  private time(): Date {
    const value = this.now();
    if (!isIntentDate(value)) throw new ApiTokenIntentError();
    return new Date(value);
  }
  private async safeRead<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (error) {
      if (error instanceof ApiTokenActionProofError) throw error;
      throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    }
  }
}
