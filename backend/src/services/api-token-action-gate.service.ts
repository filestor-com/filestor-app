import { CredentialPolicyError, type ProofRequiredApiTokenContext } from "./api-token-access-policy.service";
import { actionDescriptor, type ApiTokenWorkspaceActionInput } from "./api-token-action-descriptors";
import type {
  ApiTokenActionBinding, ApiTokenActionBoundDeleteUnitOfWork, ApiTokenActionCanonicalInput, ApiTokenActionDisplayFacts,
  ApiTokenActionImpactQuery, ApiTokenActionOperation, ApiTokenActionProofCryptoPort, ApiTokenActionRequestRecord,
  ApiTokenActionRequestState, ApiTokenActionResolvedTarget, ApiTokenActionReviewedState,
} from "./api-token-action-proof-ports";
import { isPlatformImpactQuery } from "../utils/platform-action-kinds";
import { ApiTokenActionProofError, type ApiTokenActionProofService } from "./api-token-action-proof.service";
import type { ApiTokenMemberRole } from "./api-token-principal-ports";
import type { ActionProofAuditAction, SecurityAuditActor, AccountSecurityAuditEmit } from "./security-audit-ports";

/** Pure display projector supplied at composition (presenter layer). `facts`
 *  is the J/4.6 evaluator's frozen display-only object, or null. */
export type ApiTokenActionDisplayProjector = (operationId: ApiTokenActionOperation, input: ApiTokenActionCanonicalInput,
  dependents: readonly string[] | null, targets: ReadonlyArray<ApiTokenActionResolvedTarget | null>,
  mark: (value: string) => string, facts: ApiTokenActionDisplayFacts | null) => Record<string, unknown>;

/** The reviewed impact a redeemed cascading delete must still match at the
 *  delete itself (decision 30, A.11), or the reviewed pre-state a redeemed
 *  account-scope change must still match at its write (J/4.6). */
export interface ApiTokenActionBoundImpact {
  readonly operationId: ApiTokenActionOperation;
  readonly query: ApiTokenActionImpactQuery;
  readonly fingerprint: string;
}

export type ApiTokenActionGateOutcome =
  /** Committed `approved → redeemed`; the handler runs with this fresh context.
   *  `impact` is set exactly when the redeemed request stored a fingerprint. */
  | { readonly kind: "redeemed"; readonly context: ProofRequiredApiTokenContext; readonly impact: ApiTokenActionBoundImpact | null }
  /** 403 ACTION_REAUTH_REQUIRED with this state; `request` is null for invalid references. */
  | { readonly kind: "continuation"; readonly state: ApiTokenActionRequestState; readonly request: ApiTokenActionRequestRecord | null }
  | { readonly kind: "limited"; readonly retryAfter: number };

export interface ApiTokenActionGateRequest {
  /** A workspace/account context, or a K/1b `platform` one, marked proofRequired. */
  readonly context: ProofRequiredApiTokenContext;
  /** `${method} ${matched Elysia route}`. */
  readonly routeKey: string;
  readonly input: ApiTokenWorkspaceActionInput;
  /** The raw `X-Filestor-Action-Proof` value, or null when absent. */
  readonly reference: string | null;
  /** Trusted-proxy address only; never a raw forwarded header. */
  readonly address: string | null;
}

/** Narrow account-audit binding (B/4 sink); never the org log. */
export interface ApiTokenActionAuditPort { bindAccount(actor: SecurityAuditActor): AccountSecurityAuditEmit; }

/** J/4.2 proof gate use case (§4.5, §4.6, §5.2–§5.3). It runs only after C/1
 *  credential, policy, B/3 resolution, scope, static role, strict billing and
 *  Elysia validation have succeeded for the presenting PAT. It never
 *  authorizes on its own: redemption re-checks every live fact under the
 *  J/4.1 locks, and the handler then runs with the context built from them. */
export class ApiTokenActionGateService {
  constructor(
    private readonly proofs: Pick<ApiTokenActionProofService, "findOrCreate" | "redeem" | "status" | "cancel">,
    private readonly crypto: Pick<ApiTokenActionProofCryptoPort, "digestAction" | "displayMark" | "fingerprintImpact">,
    private readonly audit: ApiTokenActionAuditPort,
    private readonly display: ApiTokenActionDisplayProjector,
    private readonly boundDeletes: ApiTokenActionBoundDeleteUnitOfWork,
  ) {}

  async admit(request: ApiTokenActionGateRequest): Promise<ApiTokenActionGateOutcome> {
    const { context } = request;
    const descriptor = actionDescriptor(request.routeKey);
    // A proof-required route without a reviewed descriptor cannot adopt the
    // gate: it keeps the bare refusal.
    if (!descriptor || context.proofRequired !== true || context.actionProof === true) throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
    const binding = this.binding(context);
    let projected: ApiTokenActionCanonicalInput, actionDigest: string;
    try {
      projected = descriptor.project(request.input);
      actionDigest = this.crypto.digestAction({ ...binding, operationId: descriptor.operationId, route: descriptor.route, ...projected });
    } catch { throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE"); }
    const impact = this.safely(() => descriptor.impact(request.input, binding));
    if (request.reference === null) {
      const targets = this.safely(() => descriptor.targets(request.input));
      const facts = this.safely(() => descriptor.displayFacts?.(request.input, binding) ?? null);
      const mark = (value: string) => this.crypto.displayMark(value);
      const created = await this.proofs.findOrCreate({
        binding, operationId: descriptor.operationId, routeIdentity: descriptor.route, actionDigest, impact, targets, facts,
        display: (dependents, resolved, evaluated) => this.display(descriptor.operationId, projected, dependents, resolved, mark, evaluated),
        address: request.address,
      });
      if (created.outcome === "limited") return { kind: "limited", retryAfter: created.retryAfter };
      if (created.outcome === "created") this.emit(binding, "api_token.action_proof.request", created.request);
      // An approved match without the header is never implicitly redeemed.
      return { kind: "continuation", state: created.request.state, request: created.request };
    }
    const result = await this.proofs.redeem({ binding, requestId: request.reference, operationId: descriptor.operationId,
      actionDigest, liveAuthority: facts => descriptor.liveAuthority(facts), impact, address: request.address,
      // K/1b: a platform descriptor's execution budget (decision 15).
      budget: "executionBudget" in descriptor ? descriptor.executionBudget : null });
    if (!result.redeemed) return { kind: "continuation", state: result.state, request: result.request };
    this.emit(binding, "api_token.action_proof.redeem", result.request);
    const { owner, member } = result.facts;
    const stored = result.request.impactFingerprint;
    if ((stored === null) !== (impact === null)) throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    // Fresh context from the rows locked by the redemption transaction, not
    // the boundary's pre-gate snapshot. Bound billing stays the request-start
    // decision, as for every workspace request.
    return { kind: "redeemed", context: Object.freeze({
      ...context,
      // The stored appRole is the K/1b platform predicate's input: the value
      // read under the redemption's owner lock, not the boundary snapshot.
      user: Object.freeze({ ...context.user, role: owner.role, ...(owner.appRole === undefined ? {} : { appRole: owner.appRole ?? "" }) }),
      member: Object.freeze({ ...context.member, role: member.role as ApiTokenMemberRole }),
      actionProof: true as const,
    }), impact: impact && stored ? Object.freeze({ operationId: descriptor.operationId, query: Object.freeze({ ...impact }), fingerprint: stored }) : null };
  }

  /** Handler-time enforcement of decision 30 for a redeemed cascading delete:
   *  one transaction locks the parents and dependents, recomputes the keyed
   *  fingerprint and runs the domain delete only when it equals the reviewed
   *  one. Otherwise nothing is deleted and the (already spent) grant yields
   *  `409 ACTION_PROOF_IMPACT_CHANGED`: a definite "not executed" outcome. */
  async deleteBound(impact: ApiTokenActionBoundImpact): Promise<void> {
    try {
      await this.boundDeletes.run(async tx => {
        const ids = await tx.lockDependentIds(impact.query);
        const current = this.crypto.fingerprintImpact({ operationId: impact.operationId, organizationId: impact.query.organizationId, ids });
        if (current !== impact.fingerprint) throw new ApiTokenActionProofError("ACTION_PROOF_IMPACT_CHANGED");
        await tx.deleteTarget(impact.query);
      });
    } catch (error) {
      if (error instanceof ApiTokenActionProofError) throw new ApiTokenActionProofError(error.code);
      // No SQL or adapter detail escapes.
      throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    }
  }

  /** J/4.6 handler-time reviewed-state verifier of a redeemed account-scope
   *  change (decisions 38 and 41). The domain service owns the transaction and
   *  the write; it computes the pre-state IDs from the row it locked and calls
   *  `verify` before writing. A mismatch throws `ACTION_PROOF_IMPACT_CHANGED`:
   *  the (already spent) grant yields a definite "not executed" outcome. No
   *  fingerprint or plaintext pre-state leaves this object. */
  reviewedState(impact: ApiTokenActionBoundImpact): ApiTokenActionReviewedState {
    // J/4.6 account pre-states and K/1b platform pre-states; a cascading
    // delete uses deleteBound instead.
    if (impact.query.kind !== "account-handle" && impact.query.kind !== "account-domain" && impact.query.kind !== "organization-cascade"
      && !isPlatformImpactQuery(impact.query)) {
      throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    }
    const { operationId, fingerprint } = impact, organizationId = impact.query.organizationId;
    return Object.freeze({
      operationId,
      verify: (ids: readonly string[]): void => {
        let current: string;
        try { current = this.crypto.fingerprintImpact({ operationId, organizationId, ids: [...ids] }); }
        catch { throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE"); }
        if (current !== fingerprint) throw new ApiTokenActionProofError("ACTION_PROOF_IMPACT_CHANGED");
      },
    });
  }

  /** The presenting token's own request; foreign and unknown are absent. */
  status(binding: ApiTokenActionBinding, requestId: string) { return this.proofs.status(binding, requestId); }

  /** Idempotent PAT cancellation; one account event per actual change. */
  async cancel(binding: ApiTokenActionBinding, requestId: string): Promise<void> {
    const result = await this.proofs.cancel(binding, requestId);
    if (result.changed) this.emit(binding, "api_token.action_proof.cancel", result.request);
  }

  private binding(context: ProofRequiredApiTokenContext): ApiTokenActionBinding {
    const principal = context.principal;
    if (principal?.kind !== "apiToken" || principal.memberId !== context.member.id) throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
    return Object.freeze({ userId: context.user.id, organizationId: context.organizationId, memberId: context.member.id, tokenId: principal.tokenId });
  }

  private safely<T>(work: () => T): T {
    try { return work(); } catch { throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE"); }
  }

  /** Account audience only (§4.10): token, operation and request ID; no
   *  digest, display, params, org or target IDs. Best effort, after commit. */
  private emit(binding: ApiTokenActionBinding, action: Extract<ActionProofAuditAction, `${string}.${"request" | "redeem" | "cancel"}`>,
    request: ApiTokenActionRequestRecord): void {
    try {
      // The discarded promise always has a rejection handler, so a failing
      // sink can never surface as an unhandled rejection.
      Promise.resolve(this.audit.bindAccount({ userId: binding.userId, principal: { kind: "apiToken", tokenId: binding.tokenId } })({
        action, outcome: "success", tokenId: binding.tokenId, operationId: request.operationId, actionRequestId: request.id,
      })).catch(() => { /* Audit delivery never affects the operation. */ });
    } catch { /* Audit delivery never affects the operation. */ }
  }
}
