import type { UnitOfWork } from "./unit-of-work";
import type { ApiTokenBudgetTransactionPort } from "./api-token-rate-budget.service";
import type {
  AccountOrganizationActorPort, AccountOrganizationCallerToken, AccountOrganizationIdentity, LockedAccountMembership,
} from "./account-organization-ports";
import type { OrganizationInvitationRole } from "../../shared/src/organization-invitations";

/** G/1 bound-organization invitations (docs/design/api-token-invitations-membership.md).
 *  The same credential-free facts of the presented, boundary-resolved PAT as
 *  F/2 and F/3: no raw token, digest, session, request or scope list. */
export type OrganizationInvitationIdentity = AccountOrganizationIdentity;
export type OrganizationInvitationActorPort = AccountOrganizationActorPort;

/** One invitation row, explicitly projected (no team or other column). */
export interface OrganizationInvitationRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly email: string;
  readonly role: string | null;
  readonly status: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly inviterId: string;
}

/** The validated create input: the lowercased address and one Filestor role. */
export interface OrganizationInvitationCreateRequest {
  readonly email: string;
  readonly role: OrganizationInvitationRole;
}

/** The organization facts a create decides on: its name (for the email) and
 *  the stored metadata that carries the plan. */
export interface InvitationOrganizationFacts { readonly id: string; readonly name: string; readonly metadata: string | null }

/** The seat, member and pending-invitation reads a create decides on. On the
 *  pre-gate snapshot they are plain reads; inside the create transaction they
 *  run after the organization `FOR UPDATE`, which freezes every member and
 *  invitation INSERT into it, so their answers are stable until commit. */
export interface OrganizationInvitationFactsPort {
  /** Members plus every `pending` invitation unexpired at `now` (`countSeats`, FIX-14). */
  countSeats(organizationId: string, now: Date): Promise<number>;
  /** A user with exactly this (lowercased) email has a member row here. */
  isMemberByEmail(organizationId: string, email: string): Promise<boolean>;
  /** A `pending` invitation for this (lowercased) email expires after `now`. */
  hasOpenInvitation(organizationId: string, email: string, now: Date): Promise<boolean>;
}

/** §4.2 pre-gate snapshot: no lock, no write. */
export interface OrganizationInvitationPrecheckPort extends OrganizationInvitationFactsPort {
  readOrganization(organizationId: string): Promise<InvitationOrganizationFacts | null>;
}

export interface InvitationOwnerRow {
  readonly id: string; readonly name: string; readonly email: string;
  readonly banned: boolean | null; readonly banExpires: Date | null;
}

/** §4.3: one primary READ COMMITTED transaction on the root executor, in
 *  canonical order: owner row (FOR NO KEY UPDATE, never FOR UPDATE: it must
 *  not conflict with the KEY SHARE an invitation or share-link INSERT takes on
 *  its user key, or that INSERT and this transaction can deadlock) → bound
 *  organization (FOR UPDATE)
 *  → bound member (FOR SHARE) → caller token read → the facts → INSERT. */
export interface OrganizationInvitationCreateTransactionPort extends OrganizationInvitationFactsPort {
  lockLiveOwner(userId: string): Promise<InvitationOwnerRow | null>;
  lockOrganization(organizationId: string): Promise<InvitationOrganizationFacts | null>;
  lockBoundMember(binding: { memberId: string; userId: string; organizationId: string }): Promise<LockedAccountMembership | null>;
  readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null>;
  insertInvitation(row: OrganizationInvitationRecord): Promise<OrganizationInvitationRecord>;
}
export type OrganizationInvitationCreateUnitOfWork = UnitOfWork<{ invitations: OrganizationInvitationCreateTransactionPort }>;

/** §5: owner row (FOR NO KEY UPDATE, as for create) → bound organization (FOR SHARE) → bound member
 *  (FOR SHARE) → caller token read → the invitation row (FOR UPDATE, matched
 *  on ID and organization) → budget rows (leaf) → the status UPDATE. */
export interface OrganizationInvitationCancelTransactionPort {
  lockLiveOwner(userId: string): Promise<InvitationOwnerRow | null>;
  lockOrganization(organizationId: string): Promise<boolean>;
  lockBoundMember(binding: { memberId: string; userId: string; organizationId: string }): Promise<LockedAccountMembership | null>;
  readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null>;
  lockInvitation(organizationId: string, invitationId: string): Promise<OrganizationInvitationRecord | null>;
  /** `pending` → `canceled` on the locked row; returns the updated row. */
  cancelInvitation(invitationId: string): Promise<OrganizationInvitationRecord | null>;
}
export type OrganizationInvitationCancelUnitOfWork = UnitOfWork<{
  invitations: OrganizationInvitationCancelTransactionPort; budget: ApiTokenBudgetTransactionPort;
}>;

/** The invitation email, sent after commit with the same renderer and sender
 *  as Better Auth's `sendInvitationEmail`. A throw means it was not sent. */
export interface OrganizationInvitationMailerPort {
  send(message: {
    readonly invitationId: string; readonly email: string; readonly role: string;
    readonly organizationName: string; readonly inviterName: string; readonly inviterEmail: string | null;
    readonly expiresAt: Date;
  }): Promise<void>;
}
