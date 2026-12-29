import { roles } from "@filestor/shared/permissions";
import { isOrganizationInvitationRole, organizationInvitationEmail } from "../../shared/src/organization-invitations";
import type {
  InvitationOrganizationFacts, OrganizationInvitationActorPort, OrganizationInvitationCancelUnitOfWork, OrganizationInvitationCreateRequest,
  OrganizationInvitationCreateUnitOfWork, OrganizationInvitationFactsPort, OrganizationInvitationIdentity, OrganizationInvitationMailerPort,
  OrganizationInvitationPrecheckPort, OrganizationInvitationRecord,
} from "./organization-invitation-ports";
import { ApiTokenBudgetError, type ApiTokenRateBudgetService } from "./api-token-rate-budget.service";
import { AUDIT_ACTIONS } from "./audit.service";
import type { AuditEmit } from "./request-context";
import { INVITE_DENIED_INDIVIDUAL, INVITE_DENIED_TEAM_CAP, TEAM_PLAN_MEMBER_CAP, invitationPlan } from "./organization-plan.service";
import { recognizedOrganizationRole, validReadIdentity } from "./principal-read.service";
import { isLiveCallerToken, isLiveTokenActor, validDate } from "./organization-token-actor";

export type OrganizationInvitationErrorCode = "INVALID_API_TOKEN" | "INVALID_QUERY" | "INVALID_BODY" | "FORBIDDEN"
  | "INVITATIONS_NOT_ON_PLAN" | "SEAT_LIMIT_REACHED" | "ALREADY_MEMBER" | "ALREADY_INVITED" | "INVITATION_NOT_FOUND"
  | "INVITATION_NOT_PENDING" | "ACTION_REAUTH_REQUIRED" | "ORGANIZATION_INVITATIONS_UNAVAILABLE";
export class OrganizationInvitationError extends Error {
  constructor(readonly code: OrganizationInvitationErrorCode) {
    super({ INVALID_API_TOKEN: "Invalid API token", INVALID_QUERY: "Invalid query", INVALID_BODY: "Invalid body",
      FORBIDDEN: "You are not allowed to manage invitations for this organization",
      // The session plan gate's own messages (middleware/plan-gate.ts).
      INVITATIONS_NOT_ON_PLAN: INVITE_DENIED_INDIVIDUAL, SEAT_LIMIT_REACHED: INVITE_DENIED_TEAM_CAP,
      ALREADY_MEMBER: "User is already a member of this organization",
      ALREADY_INVITED: "User is already invited to this organization",
      INVITATION_NOT_FOUND: "Invitation not found",
      INVITATION_NOT_PENDING: "Only a pending invitation can be canceled",
      ACTION_REAUTH_REQUIRED: "Fresh human authentication is required",
      ORGANIZATION_INVITATIONS_UNAVAILABLE: "Invitation operation is temporarily unavailable" }[code]);
    this.name = "OrganizationInvitationError";
  }
}

/** The configured invitation lifetime (`invitationExpiresIn` in auth.ts). */
export const ORGANIZATION_INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
/** Invitation IDs are opaque; anything longer is simply not one (the same 404). */
const MAX_INVITATION_ID_LENGTH = 256;

const authorizes = (role: string, permission: { invitation: string[] }): boolean => {
  const known = recognizedOrganizationRole(role);
  return known !== null && roles[known].authorize(permission as never).success === true;
};

/** Validates the closed create body (§4.1). Null when anything is off. */
export function organizationInvitationCreateRequest(input: { email: unknown; role: unknown }): OrganizationInvitationCreateRequest | null {
  const email = organizationInvitationEmail(input.email);
  if (email === null || !isOrganizationInvitationRole(input.role)) return null;
  return Object.freeze({ email, role: input.role });
}

/** §4.3 step 5, in the session's order, over one consistent set of facts. */
async function decideCreate(actorRole: string, organization: InvitationOrganizationFacts, request: OrganizationInvitationCreateRequest,
  facts: OrganizationInvitationFactsPort, now: Date): Promise<void> {
  if (!authorizes(actorRole, { invitation: ["create"] })) throw new OrganizationInvitationError("FORBIDDEN");
  // Better Auth's creator-role rule: only an owner may invite an owner.
  if (request.role === "owner" && actorRole !== "owner") throw new OrganizationInvitationError("FORBIDDEN");
  const plan = invitationPlan(organization.metadata);
  if (plan === "individual") throw new OrganizationInvitationError("INVITATIONS_NOT_ON_PLAN");
  const seats = await facts.countSeats(organization.id, now);
  if (!Number.isSafeInteger(seats) || seats < 0) throw new OrganizationInvitationError("ORGANIZATION_INVITATIONS_UNAVAILABLE");
  if (plan === "team" && seats >= TEAM_PLAN_MEMBER_CAP) throw new OrganizationInvitationError("SEAT_LIMIT_REACHED");
  if (await facts.isMemberByEmail(organization.id, request.email)) throw new OrganizationInvitationError("ALREADY_MEMBER");
  if (await facts.hasOpenInvitation(organization.id, request.email, now)) throw new OrganizationInvitationError("ALREADY_INVITED");
}

export interface OrganizationInvitationCreated {
  readonly invitation: OrganizationInvitationRecord;
  readonly emailDelivery: "sent" | "failed";
}

/** G/1 token-native invitation create and cancel for the token's bound
 *  organization (docs/design/api-token-invitations-membership.md §§4–5). No
 *  organization selector, no Better Auth endpoint, no headerless system
 *  action. Every authority, plan and seat decision is taken again inside the
 *  mutation's own primary transaction on rows it locked in canonical order,
 *  at a clock read after the lock it depends on. */
export class OrganizationInvitationService {
  constructor(
    private readonly actors: OrganizationInvitationActorPort,
    private readonly precheck: OrganizationInvitationPrecheckPort,
    private readonly creates: OrganizationInvitationCreateUnitOfWork,
    private readonly cancels: OrganizationInvitationCancelUnitOfWork,
    private readonly budget: Pick<ApiTokenRateBudgetService, "chargeWithin">,
    private readonly mailer: OrganizationInvitationMailerPort,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  /** §4.2: the unlocked pre-gate snapshot, so no human is asked to approve an
   *  invitation that cannot be created. The transaction repeats every check. */
  async precheckCreate(identity: OrganizationInvitationIdentity, request: OrganizationInvitationCreateRequest): Promise<void> {
    await this.safe(async () => {
      if (!await isLiveTokenActor(this.actors, identity, this.clock())) throw new OrganizationInvitationError("INVALID_API_TOKEN");
      const actor = await this.actors.readActorMembership({ userId: identity.userId, organizationId: identity.organizationId, memberId: identity.memberId });
      if (!actor || actor.id !== identity.memberId) throw new OrganizationInvitationError("INVALID_API_TOKEN");
      const organization = await this.precheck.readOrganization(identity.organizationId);
      if (!organization || organization.id !== identity.organizationId) throw new OrganizationInvitationError("INVALID_API_TOKEN");
      await decideCreate(actor.role, organization, request, this.precheck, this.clock());
    });
  }

  /** §4.3: the redeemed creation. `actionProof` is the handler-phase fact
   *  that the J/4 gate redeemed an approval for exactly this request. */
  async create(identity: OrganizationInvitationIdentity, request: OrganizationInvitationCreateRequest, actionProof: boolean,
    audit: AuditEmit): Promise<OrganizationInvitationCreated> {
    if (actionProof !== true) throw new OrganizationInvitationError("ACTION_REAUTH_REQUIRED");
    const validated = organizationInvitationCreateRequest(request);
    if (!validated || validated.email !== request.email) throw new OrganizationInvitationError("INVALID_BODY");
    const committed = await this.safe(async () => {
      if (!await isLiveTokenActor(this.actors, identity, this.clock())) throw new OrganizationInvitationError("INVALID_API_TOKEN");
      return this.creates.run(async ({ invitations }) => {
        // 1. Owner row: a ban committed while this waits refuses the create.
        const owner = await invitations.lockLiveOwner(identity.userId);
        if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new OrganizationInvitationError("INVALID_API_TOKEN");
        // 2. The bound organization FOR UPDATE: no member or invitation can be
        //    inserted into it, and its plan cannot change, until commit.
        const organization = await invitations.lockOrganization(identity.organizationId);
        if (!organization || organization.id !== identity.organizationId) throw new OrganizationInvitationError("INVALID_API_TOKEN");
        // 3. The exact bound member FOR SHARE.
        const member = await invitations.lockBoundMember({ memberId: identity.memberId, userId: identity.userId, organizationId: identity.organizationId });
        if (!member || member.id !== identity.memberId || member.userId !== identity.userId || member.organizationId !== identity.organizationId
          || recognizedOrganizationRole(member.role) === null) throw new OrganizationInvitationError("INVALID_API_TOKEN");
        // 4. The presented token, at a clock read after every lock wait.
        const now = this.clock();
        if (!isLiveCallerToken(await invitations.readCallerToken(identity.tokenId, identity.userId), identity, now)) {
          throw new OrganizationInvitationError("INVALID_API_TOKEN");
        }
        // 5. Role, plan, seats, member and pending invitation on locked state.
        await decideCreate(member.role, organization, validated, invitations, now);
        // 6. The invitation row.
        const row: OrganizationInvitationRecord = Object.freeze({
          id: this.newId(), organizationId: identity.organizationId, email: validated.email, role: validated.role, status: "pending",
          expiresAt: new Date(now.getTime() + ORGANIZATION_INVITATION_LIFETIME_MS), createdAt: now, inviterId: identity.userId,
        });
        const inserted = await invitations.insertInvitation(row);
        if (inserted.id !== row.id || inserted.organizationId !== row.organizationId || inserted.email !== row.email || inserted.status !== "pending") {
          throw new OrganizationInvitationError("ORGANIZATION_INVITATIONS_UNAVAILABLE");
        }
        return { invitation: inserted, organizationName: organization.name, inviterName: owner.name, inviterEmail: owner.email };
      });
    });
    // After COMMIT only: the org audit, then the email (§4.4).
    this.emit(audit, { action: AUDIT_ACTIONS.MemberInviteCreate, targetType: "member", targetId: committed.invitation.email,
      metadata: { role: validated.role } });
    let emailDelivery: "sent" | "failed" = "sent";
    try {
      await this.mailer.send({ invitationId: committed.invitation.id, email: committed.invitation.email, role: validated.role,
        organizationName: committed.organizationName, inviterName: committed.inviterName, inviterEmail: committed.inviterEmail || null,
        expiresAt: committed.invitation.expiresAt });
    } catch {
      // The invitation stays committed; the reply says no email went out.
      // Nothing about the address or the provider error is logged.
      console.warn("organization invitation email failed (invitation committed)");
      emailDelivery = "failed";
    }
    return { invitation: committed.invitation, emailDelivery };
  }

  /** §5: cancel one pending invitation of the bound organization. */
  async cancel(identity: OrganizationInvitationIdentity, invitationId: string, audit: AuditEmit): Promise<OrganizationInvitationRecord> {
    if (typeof invitationId !== "string" || invitationId.length === 0 || invitationId.length > MAX_INVITATION_ID_LENGTH) {
      throw new OrganizationInvitationError("INVITATION_NOT_FOUND");
    }
    const canceled = await this.safe(async () => {
      if (!await isLiveTokenActor(this.actors, identity, this.clock())) throw new OrganizationInvitationError("INVALID_API_TOKEN");
      return this.cancels.run(async ({ invitations, budget }) => {
        const owner = await invitations.lockLiveOwner(identity.userId);
        if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new OrganizationInvitationError("INVALID_API_TOKEN");
        // FOR SHARE: blocks a concurrent deletion, not other writers' KEY SHARE.
        if (!await invitations.lockOrganization(identity.organizationId)) throw new OrganizationInvitationError("INVALID_API_TOKEN");
        const member = await invitations.lockBoundMember({ memberId: identity.memberId, userId: identity.userId, organizationId: identity.organizationId });
        if (!member || member.id !== identity.memberId || member.userId !== identity.userId || member.organizationId !== identity.organizationId
          || recognizedOrganizationRole(member.role) === null) throw new OrganizationInvitationError("INVALID_API_TOKEN");
        if (!isLiveCallerToken(await invitations.readCallerToken(identity.tokenId, identity.userId), identity, this.clock())) {
          throw new OrganizationInvitationError("INVALID_API_TOKEN");
        }
        if (!authorizes(member.role, { invitation: ["cancel"] })) throw new OrganizationInvitationError("FORBIDDEN");
        // Matched on ID AND organization: a foreign ID is the unknown-ID 404.
        const invitation = await invitations.lockInvitation(identity.organizationId, invitationId);
        if (!invitation || invitation.id !== invitationId || invitation.organizationId !== identity.organizationId) {
          throw new OrganizationInvitationError("INVITATION_NOT_FOUND");
        }
        if (invitation.status !== "pending") throw new OrganizationInvitationError("INVITATION_NOT_PENDING");
        await this.budget.chargeWithin(budget, "organization_invitation_cancel", { userId: identity.userId, tokenId: identity.tokenId }, null);
        const updated = await invitations.cancelInvitation(invitation.id);
        if (!updated || updated.id !== invitation.id || updated.status !== "canceled") throw new OrganizationInvitationError("ORGANIZATION_INVITATIONS_UNAVAILABLE");
        return updated;
      });
    });
    this.emit(audit, { action: AUDIT_ACTIONS.MemberInviteCancel, targetType: "member", targetId: canceled.id, metadata: null });
    return canceled;
  }

  private emit(audit: AuditEmit, event: Parameters<AuditEmit>[0]): void {
    try { void Promise.resolve(audit(event)).catch(() => {}); }
    catch { /* Best effort: audit never changes the committed outcome. */ }
  }

  private clock(): Date {
    const now = this.now();
    if (!validDate(now)) throw new OrganizationInvitationError("ORGANIZATION_INVITATIONS_UNAVAILABLE");
    return new Date(now.getTime());
  }

  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      // Fresh error objects: no driver message, cause or parameters escape.
      if (error instanceof OrganizationInvitationError) throw new OrganizationInvitationError(error.code);
      if (error instanceof ApiTokenBudgetError) throw new ApiTokenBudgetError(error.code, error.retryAfter);
      throw new OrganizationInvitationError("ORGANIZATION_INVITATIONS_UNAVAILABLE");
    }
  }
}
