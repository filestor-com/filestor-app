import type { PreparedSession } from "./session-provisioning.service";
import type { GoogleIdentity } from "./google-oauth.service";
// Invitation use cases — invitation reads, the workspace display-name
// lookup, the password acceptance (SEC-02) and the Google-invite
// session-minting transaction. Module-level functions taking an injected
// deps bundle (M6); request/response handling stays in the route.
import { INVITATION_LINK_INVALID, type InvitationAcceptErrorCode } from "@filestor/shared/invitation-acceptance";
import { signInBlockedByBilling } from "../auth/plugins/subscription-required-hook";
import { appRoleForIdentity } from "./account-provisioning-policy.service";
import {
  isActiveBan,
  markUserEmailVerified,
  rollbackProvisionedUser,
  sessionInsertValues,
} from "./session-provisioning.service";
import { normalizeEmail } from "../utils/identity";
import { InvitationAcceptanceTokenService } from "./invitation-acceptance-token.service";
import { DOWNGRADE_PENDING_MESSAGE, INVITATION_REFUSED_INDIVIDUAL, INVITATION_REFUSED_INDIVIDUAL_CODE } from "./invitation-membership.service";
import { hasPendingSeatDowngrade, parsePlanMetadata } from "./organization-plan.service";
import type { AuthUserRow, InvitationRow } from "./auth-read-ports";
import type { SignupDeps } from "./signup-ports";

/** The subset of SignupDeps the invitation flow touches —
 *  `provisioning` is here because the mark-verified / rollback calls go
 *  through session-provisioning helpers on the same bundle. */
export type InvitationDeps = Pick<
  SignupDeps,
  "authRead" | "orgs" | "provisioning" | "provisionTx" | "invitationTokens" | "sessionDelivery"
>;

export function invitationExpired(
  invitation: Pick<InvitationRow, "expiresAt">,
  now = new Date(),
): boolean {
  return Boolean(invitation.expiresAt && new Date(invitation.expiresAt) < now);
}

const INVITATION_LINK_INVALID_MESSAGE =
  "This invitation link is invalid or out of date. Open the link from your most recent invitation email, " +
  "or ask a workspace admin to resend the invitation.";

/** One password acceptance's chained Better Auth calls (sign-up, sign-in,
 *  accept, set active organization). The adapter carries the resulting
 *  session between the calls and toward the browser, so this service never
 *  handles cookies or headers. */
export interface InvitationAccountSession {
  /** Create the password account. `ok: false` carries Better Auth's refusal
   *  (for example "Username is too short"). */
  signUp(input: { email: string; username: string; password: string }):
    Promise<{ ok: true; userId: string } | { ok: false; status: number; message: string }>;
  signIn(input: { username: string; password: string }): Promise<{ ok: true } | { ok: false; status: number }>;
  /** `code`: Better Auth's error code on a refusal, when the body had one. */
  acceptInvitation(invitationId: string): Promise<{ ok: true } | { ok: false; status: number; code?: string }>;
  /** Best effort: may throw; the acceptance stands either way. */
  setActiveOrganization(organizationId: string): Promise<void>;
}

/** Existing authenticated session; HTTP credentials stay in the adapter. */
export interface InvitationSessionPort extends Pick<InvitationAccountSession, "acceptInvitation" | "setActiveOrganization"> {
  currentEmail(): Promise<string | null>;
}

export type SessionInvitationAcceptance =
  | { kind: "accepted"; organizationName: string; role: string | null }
  | { kind: "failed"; status: number; error: string };

export async function acceptInvitationWithSession(
  deps: InvitationDeps,
  session: InvitationSessionPort,
  invitationId: string,
): Promise<SessionInvitationAcceptance> {
  const email = await session.currentEmail();
  if (!email) return { kind: "failed", status: 401, error: "Sign in with Google first, then accept the invitation." };
  const inv = await findPendingInvitation(deps, invitationId);
  if (!inv) return { kind: "failed", status: 404, error: "Invitation not found or already used" };
  if (invitationExpired(inv)) return { kind: "failed", status: 410, error: "Invitation has expired" };
  // Provider-agnostic proof of the addressed identity; preserve NFC and case folding.
  if (normalizeEmail(email) !== normalizeEmail(inv.email)) {
    return { kind: "failed", status: 403,
      error: `This invitation was sent to ${inv.email}. You're signed in as ${email}. Sign in with the invited account to accept.` };
  }
  const accepted = await session.acceptInvitation(invitationId);
  if (!accepted.ok) return { kind: "failed", ...acceptRefusal(accepted) };
  await session.setActiveOrganization(inv.organizationId);
  const organizationName = await workspaceNameForOrg(deps, inv.organizationId);
  return { kind: "accepted", organizationName, role: inv.role };
}

/** The invitee-facing text for a refused Better Auth accept. FIX-9's
 *  Individual-plan refusal names its cause; anything else stays generic. */
function acceptRefusal(refused: { status: number; code?: string }): { status: number; error: string } {
  if (refused.code === "WORKSPACE_DOWNGRADE_PENDING") return { status: 409, error: DOWNGRADE_PENDING_MESSAGE };
  if (refused.code === INVITATION_REFUSED_INDIVIDUAL_CODE) return { status: 409, error: INVITATION_REFUSED_INDIVIDUAL };
  return { status: refused.status >= 400 ? refused.status : 500, error: "Failed to accept invitation" };
}

/** Starts one acceptance's session. Implemented over Better Auth by
 *  `auth/invitation-account-adapter.ts`. */
export interface InvitationAccountPort<S extends InvitationAccountSession = InvitationAccountSession> {
  begin(): S;
}

/** Outcome of the password acceptance. On success the controller forwards
 *  `session`'s credentials to the browser through its adapter. */
export type PasswordInvitationAcceptance<S extends InvitationAccountSession = InvitationAccountSession> =
  | { kind: "accepted"; session: S; organizationName: string; role: string | null }
  | { kind: "failed"; status: number; error: string; code?: InvitationAcceptErrorCode };

/**
 * `POST /api/accept-invitation`: create the invited email's password account,
 * mark the address verified, sign it in and accept the invitation.
 *
 * SEC-02: the invitation ID is readable by organization managers, so it is
 * never proof of inbox ownership. This use case first requires the separate
 * acceptance secret that only the emailed link carries (checked before
 * anything else, so a missing, wrong or already used secret always gets the
 * same 403), and retires it only once the acceptance committed. Account
 * creation is serialized by the unique email, so concurrent requests with one
 * secret create at most one account, and a failed or thrown attempt leaves
 * the secret untouched for a retry; the new user is rolled back
 * (docs/design/security-invitation-acceptance-secret.md).
 */
export async function acceptInvitationWithPassword<S extends InvitationAccountSession>(
  deps: InvitationDeps,
  accounts: InvitationAccountPort<S>,
  input: { invitationId: string; token: unknown; username: string; password: string },
): Promise<PasswordInvitationAcceptance<S>> {
  const tokens = new InvitationAcceptanceTokenService(deps.invitationTokens);
  const verified = await tokens.verify(input.invitationId, input.token);
  if (!verified) {
    return { kind: "failed", status: 403, error: INVITATION_LINK_INVALID_MESSAGE, code: INVITATION_LINK_INVALID };
  }
  const inv = await findPendingInvitation(deps, input.invitationId);
  if (!inv) return { kind: "failed", status: 404, error: "Invitation not found or already used" };
  if (invitationExpired(inv)) return { kind: "failed", status: 410, error: "Invitation has expired" };

  const session = accounts.begin();
  let userId: string | null = null;
  const rollback = async () => {
    if (!userId) return;
    try {
      await rollbackProvisionedUser(deps, userId);
    } catch (err) {
      console.error("invitation acceptance: user rollback failed", { invitationId: input.invitationId, err });
    }
  };
  const fail = async (status: number, error: string): Promise<PasswordInvitationAcceptance<S>> => {
    await rollback();
    return { kind: "failed", status: status >= 400 ? status : 500, error };
  };

  try {
    // 1. Create the account for the invitation's email (never the client's).
    const signedUp = await session.signUp({ email: inv.email, username: input.username, password: input.password });
    if (!signedUp.ok) return fail(signedUp.status, signedUp.message);
    userId = signedUp.userId;

    // 2. The verified acceptance secret, delivered only to the invited
    //    inbox, proves ownership of this address.
    await markUserEmailVerified(deps, inv.email);

    // 3. Sign in again now that the user is verified, so the invitation
    //    APIs receive a valid session.
    const signedIn = await session.signIn({ username: input.username, password: input.password });
    if (!signedIn.ok) return fail(signedIn.status, "Failed to establish authenticated session");

    // A resend that landed since the first check voids this link: re-check
    // just before the membership is created and roll back if superseded.
    // (Better Auth's accept runs in its own transaction, so a resend in the
    // remaining instant between this check and its commit is a documented
    // residual; the request was authorized by a then-current secret.)
    if (!await tokens.verify(input.invitationId, input.token)) {
      await rollback();
      return { kind: "failed", status: 403, error: INVITATION_LINK_INVALID_MESSAGE, code: INVITATION_LINK_INVALID };
    }

    // 4. Accept the invitation (member row at the invited role).
    const accepted = await session.acceptInvitation(input.invitationId);
    if (!accepted.ok) {
      const refusal = acceptRefusal(accepted);
      return fail(refusal.status, refusal.error);
    }
  } catch (err) {
    await rollback();
    throw err;
  }

  // Committed: the user and membership exist and the invitation is no longer
  // pending. Everything below is best effort and never undoes it. Retiring
  // the secret is hygiene: it can no longer accept a non-pending invitation.
  try {
    await tokens.retire(verified);
  } catch (err) {
    console.error("invitation acceptance: retiring the acceptance secret failed", { invitationId: input.invitationId, err });
  }
  // If the active organization can't be set, the client sets it on next
  // sign-in.
  try {
    await session.setActiveOrganization(inv.organizationId);
  } catch (err) {
    console.error("invitation acceptance: setting the active organization failed", { invitationId: input.invitationId, err });
  }
  let organizationName = "your workspace";
  try {
    organizationName = await workspaceNameForOrg(deps, inv.organizationId);
  } catch (err) {
    console.error("invitation acceptance: workspace name lookup failed", { invitationId: input.invitationId, err });
  }
  return { kind: "accepted", session, organizationName, role: inv.role };
}

/** A refusal whose message is written for the invitee and safe to show on
 *  the public invitation page. Any other error (a database or provider
 *  failure, a unique-email collision with a concurrent first-time callback)
 *  must not be reflected there: its text can carry SQL or connection
 *  details. */
export class InvitationAcceptanceError extends Error {}

/** Shown on the invitation page when the transaction's claim loses. */
export const INVITATION_NO_LONGER_PENDING_MESSAGE = "Invitation not found or already used.";

export async function googleInvitationEligibility(deps: InvitationDeps, invitationId: string) {
  const invitation = await findPendingInvitation(deps, invitationId);
  if (!invitation) return { kind: "missing" as const };
  if (invitationExpired(invitation)) return { kind: "expired" as const };
  return { kind: "ready" as const, invitation };
}

export async function completeGoogleInvitation(deps: InvitationDeps, invitationId: string, identity: GoogleIdentity) {
  const email = normalizeEmail(identity.email);
  const name = identity.name?.trim() || email.split("@")[0];
  const eligibility = await googleInvitationEligibility(deps, invitationId);
  if (eligibility.kind === "missing") throw new InvitationAcceptanceError("Invitation not found or already used.");
  if (eligibility.kind === "expired") throw new InvitationAcceptanceError("Invitation has expired.");
  const inv = eligibility.invitation;
  if (normalizeEmail(inv.email) !== email) {
    throw new InvitationAcceptanceError(`This invitation was sent to ${inv.email}. Sign in with the invited Google account to accept.`);
  }
  const session = await createInvitationGoogleSession(deps, {
    email, name, googleSub: identity.googleSub, image: identity.image,
    invitationId, invitationEmail: inv.email, organizationId: inv.organizationId, role: inv.role,
  });
  return { ...session, name };
}

export async function findPendingInvitation(
  deps: InvitationDeps,
  invitationId: string,
): Promise<InvitationRow | null> {
  return deps.authRead.findPendingInvitation(invitationId);
}

export async function findInvitation(
  deps: InvitationDeps,
  invitationId: string,
): Promise<InvitationRow | null> {
  return deps.authRead.findInvitation(invitationId);
}

export interface InvitationContext {
  invitation: InvitationRow;
  organizationName: string;
  status: string;
}

/** Read-only context for the acceptance page; the ID is not acceptance proof. */
export async function getInvitationContext(
  deps: InvitationDeps,
  invitationId: string,
  now?: Date,
): Promise<InvitationContext | null> {
  const invitation = await findInvitation(deps, invitationId);
  if (!invitation) return null;
  const status = invitationExpired(invitation, now) ? "expired" : invitation.status;
  const organizationName = await workspaceNameForOrg(deps, invitation.organizationId);
  return { invitation, organizationName, status };
}

/** Pull a friendly workspace name for the post-accept welcome screen.
 *  Falls back to "your workspace" when the org row is somehow missing
 *  (shouldn't happen — the invitation row's FK guarantees it — but the
 *  welcome screen shouldn't 500 over a presentational lookup). */
export async function workspaceNameForOrg(
  deps: InvitationDeps,
  organizationId: string,
): Promise<string> {
  return (await deps.orgs.orgName(organizationId)) ?? "your workspace";
}

/**
 * This flow mints its own `session` row instead of going through Better
 * Auth, so NONE of the after-hooks registered in `auth.ts` fire for it —
 * neither `two-factor-oauth-hook` nor `subscription-required-hook`. Anything
 * those hooks enforce has to be re-checked here by hand, or the invitation
 * link becomes a way around them.
 */
export async function createInvitationGoogleSession(
  deps: InvitationDeps,
  params: {
    email: string;
    name: string;
    googleSub: string;
    image: string | null;
    invitationId: string;
    /** The invitation's stored email as read by the caller (SEC-09 recheck). */
    invitationEmail: string;
    organizationId: string;
    role: string | null;
  },
): Promise<{ session: PreparedSession; userId: string }> {
  const now = new Date();

  const googleAccount = await deps.authRead.findGoogleAccountJoin(params.googleSub);

  if (googleAccount && normalizeEmail(googleAccount.email) !== params.email) {
    throw new InvitationAcceptanceError("This Google account is linked to a different email address.");
  }
  if (googleAccount && isActiveBan(googleAccount, now)) {
    throw new InvitationAcceptanceError("This account cannot sign in.");
  }

  let userId = googleAccount?.userId;
  let existingUser: AuthUserRow | null = null;
  if (!userId) {
    existingUser = await deps.authRead.findUserByNormalizedEmail(params.email);
    userId = existingUser?.id ?? crypto.randomUUID();
  }
  if (existingUser && isActiveBan(existingUser, now)) {
    throw new InvitationAcceptanceError("This account cannot sign in.");
  }

  // MFA parity with `two-factor-oauth-hook`. A Google handshake is a single
  // factor; for an account that opted into TOTP it must never be enough on
  // its own. Rather than hand-rolling Better Auth's `two_factor` challenge
  // cookie + verification record here (undocumented internals, and this
  // route has no auth ctx to build them from), refuse to mint the session
  // and send the invitee through the normal login flow — where the built-in
  // hooks do challenge them. Once signed in, re-opening the invitation link
  // offers a "Join <Workspace>" button for a session whose email matches;
  // joining is click-gated, never done on page load.
  if (googleAccount?.twoFactorEnabled || existingUser?.twoFactorEnabled) {
    throw new InvitationAcceptanceError(
      "Two-factor authentication is enabled for this account. Log in below with your " +
      "authentication code, then open this invitation link again to accept.",
    );
  }

  // Billing parity with `subscription-required-hook`: the invited org counts
  // as a membership-to-be, so a workspace whose subscription lapsed can't
  // hand out invitations as a way back in.
  //
  // Fails CLOSED on a DB error, and replaces the driver's message with a
  // generic one: the caller reflects `err.message` into the redirect's query
  // string, which an unauthenticated visitor sees rendered on the invitation
  // page. A Postgres error carries table/column names and the connection
  // target. `applySubscriptionRequiredHook` makes the same trade — log the
  // detail, return "temporarily unavailable".
  let billingBlocked: boolean;
  try {
    billingBlocked = await signInBlockedByBilling(userId, params.organizationId, deps.orgs);
  } catch (err) {
    console.error("invitation google callback: billing check failed", {
      invitationId: params.invitationId,
      organizationId: params.organizationId,
      err,
    });
    throw new InvitationAcceptanceError("Billing check is temporarily unavailable. Please try again in a moment.");
  }
  if (billingBlocked) {
    throw new InvitationAcceptanceError(
      "This workspace doesn't have an active subscription. Ask the workspace owner " +
      "to update billing, then accept the invitation again.",
    );
  }

  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
  // Prepare session delivery BEFORE the transaction. The adapter
  // throws when BETTER_AUTH_SECRET is unset, and the transaction below flips
  // the invitation to `accepted` — a throw after the commit would leave the
  // invitee with neither a session nor a re-claimable invitation (the
  // frontend's signed-in recovery path only fires while it's `pending`).
  const session = await deps.sessionDelivery.prepare(token);

  await deps.provisionTx.run(async ({ provisioning, orgs }) => {
    if (!googleAccount) {
      if (!existingUser) {
        await provisioning.insertUser({
          id: userId!,
          name: params.name,
          email: params.email,
          emailVerified: true,
          image: params.image,
          appRole: appRoleForIdentity(params.email, true),
          createdAt: now,
          updatedAt: now,
        });
      } else if (
        !existingUser.emailVerified ||
        !existingUser.image ||
        (appRoleForIdentity(params.email, true) === "app_admin" && existingUser.appRole !== "app_admin")
      ) {
        await provisioning.updateUser(existingUser.id, {
          emailVerified: true,
          image: existingUser.image ?? params.image,
          appRole: appRoleForIdentity(params.email, true) === "app_admin" ? "app_admin" : existingUser.appRole,
          updatedAt: now,
        });
      }
      await provisioning.insertAccount({
        id: crypto.randomUUID(),
        accountId: params.googleSub,
        providerId: "google",
        userId: userId!,
        createdAt: now,
        updatedAt: now,
      });
    }

    // FIX-9: the organization row FOR UPDATE, the lock a plan change takes
    // first, so the plan read here holds until this member commits. On
    // Individual the whole transaction rolls back; the invitation stays
    // pending.
    const organization = await orgs.lockBillingRow(params.organizationId);
    if ((parsePlanMetadata(organization?.metadata) ?? "team") === "individual") {
      throw new InvitationAcceptanceError(INVITATION_REFUSED_INDIVIDUAL);
    }

    if (hasPendingSeatDowngrade(organization?.metadata)) {
      throw new InvitationAcceptanceError(DOWNGRADE_PENDING_MESSAGE);
    }
    const existingMember = await orgs.findMember(params.organizationId, userId!);

    if (!existingMember) {
      await orgs.insertMember({
        id: crypto.randomUUID(),
        organizationId: params.organizationId,
        userId: userId!,
        role: params.role ?? "member",
        createdAt: now,
      });
    }

    // SEC-09: the use case read the invitation before this transaction. Claim it
    // here, conditionally, so a cancel, expiry, other acceptance or change
    // that committed since then rolls back every write above (user, Google
    // account, membership) and no session is minted. Ordered after the
    // member insert to keep the canonical lock order (members before
    // invitations; see api-token-invitations-membership.md).
    const claimed = await provisioning.claimPendingInvitation({
      invitationId: params.invitationId,
      email: params.invitationEmail,
      organizationId: params.organizationId,
      role: params.role,
    });
    if (!claimed) throw new InvitationAcceptanceError(INVITATION_NO_LONGER_PENDING_MESSAGE);

    await provisioning.insertSession(sessionInsertValues({
      token,
      userId: userId!,
      organizationId: params.organizationId,
      now,
    }));
  });

  return { userId: userId!, session };
}
