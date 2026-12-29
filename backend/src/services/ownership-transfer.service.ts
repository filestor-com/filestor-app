import type { AuthReadRepository } from "./auth-read-ports";
import type { UnitOfWork } from "./unit-of-work";
import { isOwnerRole } from "../permissions";
import { AUDIT_ACTIONS } from "./audit.service";
import { isActiveBan } from "./identity-policy";
import type { AuditEmit } from "./request-context";

/** The member rows an ownership transfer locked. */
export interface LockedTransferMember { readonly id: string; readonly userId: string; readonly organizationId: string; readonly role: string }

/** MED-598 (docs/design/session-revocation-lock-order.md, "Ownership transfer
 *  order"): one primary READ COMMITTED transaction on the root executor, in
 *  the canonical order owner → organization → member. The actor's owner row
 *  FOR UPDATE, the organization FOR SHARE, then the actor's and the target's
 *  member rows `ORDER BY id FOR UPDATE` in one statement, and only then the
 *  two role writes. */
export interface OwnershipTransferTransactionPort {
  /** The locked row's ban facts, or null when the user row does not exist. */
  lockActorOwner(userId: string): Promise<{ readonly banned: boolean | null; readonly banExpires: Date | null } | null>;
  /** FOR SHARE; false when the organization does not exist. */
  lockOrganization(organizationId: string): Promise<boolean>;
  /** The named rows that belong to the organization, id order, FOR UPDATE. */
  lockMembers(organizationId: string, memberIds: readonly string[]): Promise<LockedTransferMember[]>;
  setMemberRole(memberId: string, role: "owner" | "admin"): Promise<void>;
  /** F/2b: the presented token row (ID and owning user), read after the
   *  member locks (the canonical token position), frozen against revocation
   *  by the owner lock every management revocation takes. */
  readCallerToken(tokenId: string, userId: string): Promise<{ readonly id: string; readonly userId: string; readonly organizationId: string;
    readonly memberId: string; readonly revokedAt: Date | null; readonly expiresAt: Date } | null>;
}
export type OwnershipTransferUnitOfWork = UnitOfWork<{ transfers: OwnershipTransferTransactionPort }>;

export interface OwnershipTransferInput {
  readonly organizationId: string;
  readonly actorUserId: string;
  readonly actorMemberId: string;
  readonly targetMemberId: string;
}
/** The caller's fresh proof of presence. A session re-proves the password
 *  (`checkPassword` is the controller's Better Auth `signInEmail` call). */
export type OwnershipTransferProof =
  /** `password` absent: the session omitted it (refused after the owner and
   *  self-target checks, as `password-required`). */
  | { readonly kind: "password"; readonly password: string | undefined; readonly checkPassword: (email: string, password: string) => Promise<boolean> }
  /** F/2b (docs/design/api-token-organization-mutations.md §6): a PAT whose
   *  J/4 action proof the boundary gate redeemed for exactly this request.
   *  The presenting token and its user must still be live under the locks. */
  | { readonly kind: "actionProof"; readonly tokenId: string; readonly expiresAt: Date };

export interface OwnershipTransferRequest extends OwnershipTransferInput {
  /** The actor's request-start role, for the cheap pre-check before the step-up. */
  readonly actorRole: string;
}

export type OwnershipTransferOutcome = OwnershipTransferResult | { readonly kind: "step-up-failed" } | { readonly kind: "password-required" };

export type OwnershipTransferResult =
  | { readonly kind: "transferred"; readonly target: { readonly id: string; readonly userId: string } }
  /** The actor's row is gone or no longer `owner` under the locks. */
  | { readonly kind: "not-owner" }
  | { readonly kind: "target-not-found" }
  /** The target is the actor's own member row. */
  | { readonly kind: "self-target" }
  /** F/2b: the presenting token or its user lost validity under the locks. */
  | { readonly kind: "invalid-token" };

/** Ownership-transfer use cases. The controller keeps the Better Auth
 *  `signInEmail` call itself (see `verifyCurrentPassword` in
 *  `organization.routes.ts`) and hands it in as `checkPassword`, so this
 *  service never touches the auth instance. */
export class OwnershipTransferService {
  constructor(
    private readonly authRead: Pick<AuthReadRepository, "findUserEmailById">,
    private readonly transfers: OwnershipTransferUnitOfWork,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Step-up check: re-prove the current owner's password. A missing
   *  owner email collapses into the same `false` as a wrong password —
   *  the caller audits and responds identically for both. */
  async verifyOwnerStepUp(
    ownerUserId: string,
    password: string,
    checkPassword: (email: string, password: string) => Promise<boolean>,
  ): Promise<boolean> {
    const ownerEmail = await this.authRead.findUserEmailById(ownerUserId);
    if (!ownerEmail) return false;
    return checkPassword(ownerEmail, password);
  }

  /** The ownership-transfer use case: request-start owner and self-target
   *  checks, the fresh proof (a failed password step-up is audited), the
   *  ordered role swap and the success audit. The one entry point: the
   *  transactional swap is not callable without the proof. */
  async transferOwnership(request: OwnershipTransferRequest, proof: OwnershipTransferProof, audit: AuditEmit): Promise<OwnershipTransferOutcome> {
    if (!isOwnerRole(request.actorRole)) return { kind: "not-owner" };
    if (request.targetMemberId === request.actorMemberId) return { kind: "self-target" };
    // Step-up auth: a valid session cookie alone isn't enough to permanently
    // hand off ownership; the owner re-proves the password. A PAT instead
    // proved a fresh human approval of this exact request (the J/4 gate).
    if (proof.kind === "password" && proof.password === undefined) return { kind: "password-required" };
    if (proof.kind === "password" && !await this.verifyOwnerStepUp(request.actorUserId, proof.password!, proof.checkPassword)) {
      // One reason value covers both the wrong-password and missing-owner-email
      // branches: collapsing them leaks no internal state to audit readers.
      this.emit(audit, { action: AUDIT_ACTIONS.OwnershipTransferStepUpFailed, targetType: "member", targetId: request.targetMemberId,
        metadata: { reason: "wrong_password" } });
      return { kind: "step-up-failed" };
    }
    const result = await this.transfer(request, proof.kind === "actionProof" ? { tokenId: proof.tokenId, expiresAt: proof.expiresAt } : null);
    if (result.kind === "transferred") {
      this.emit(audit, { action: AUDIT_ACTIONS.OwnershipTransfer, targetType: "member", targetId: result.target.id,
        metadata: { targetUserId: result.target.userId } });
    }
    return result;
  }

  private emit(audit: AuditEmit, event: Parameters<AuditEmit>[0]): void {
    try { void Promise.resolve(audit(event)).catch(() => {}); } catch { /* Audit never changes the outcome. */ }
  }

  /** The role swap, decided on the rows it locked (MED-598). The actor must
   *  still be the exact `owner` row of the organization when its lock is
   *  granted, so a demotion committed after the request started is refused;
   *  the target must belong to the same organization. The target becomes
   *  `owner` in the same transaction that demotes the actor, so the
   *  organization never loses its last owner. */
  private async transfer(input: OwnershipTransferInput, token: { tokenId: string; expiresAt: Date } | null): Promise<OwnershipTransferResult> {
    if (input.actorMemberId === input.targetMemberId) return { kind: "self-target" };
    return this.transfers.run(async ({ transfers }) => {
      const owner = await transfers.lockActorOwner(input.actorUserId);
      if (!owner) return token ? { kind: "invalid-token" } : { kind: "not-owner" };
      // A ban committed while this waited refuses a token transfer.
      if (token && isActiveBan(owner, this.now())) return { kind: "invalid-token" };
      if (!await transfers.lockOrganization(input.organizationId)) return token ? { kind: "invalid-token" } : { kind: "not-owner" };
      const rows = await transfers.lockMembers(input.organizationId, [input.actorMemberId, input.targetMemberId]);
      if (token) {
        // The token's own binding is the actor row; a revocation, expiry or
        // lost membership committed while this waited refuses the transfer,
        // decided at a clock read after the last lock wait.
        const caller = await transfers.readCallerToken(token.tokenId, input.actorUserId);
        const at = this.now();
        if (!caller || caller.id !== token.tokenId || caller.userId !== input.actorUserId || caller.organizationId !== input.organizationId
          || caller.memberId !== input.actorMemberId || caller.revokedAt !== null || !(caller.expiresAt instanceof Date) || caller.expiresAt <= at
          || !rows.some(row => row.id === input.actorMemberId)) return { kind: "invalid-token" };
      }
      const actor = rows.find(row => row.id === input.actorMemberId);
      if (!actor || actor.userId !== input.actorUserId || actor.organizationId !== input.organizationId || !isOwnerRole(actor.role)) {
        return { kind: "not-owner" };
      }
      const target = rows.find(row => row.id === input.targetMemberId);
      if (!target || target.organizationId !== input.organizationId) return { kind: "target-not-found" };
      await transfers.setMemberRole(actor.id, "admin");
      await transfers.setMemberRole(target.id, "owner");
      return { kind: "transferred", target: { id: target.id, userId: target.userId } };
    });
  }
}
