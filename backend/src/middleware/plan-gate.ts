import type { Auth } from "../auth";
import { type InvitationPlan, INVITE_DENIED_INDIVIDUAL, INVITE_DENIED_TEAM_CAP, TEAM_PLAN_MEMBER_CAP } from "../services/organization-plan.service";

// The cap and its messages live with the plan rules, so the G/1 token
// invitation use case applies the same values (re-exported for callers).
export { TEAM_PLAN_MEMBER_CAP };

type Denial = { status: number; body: { error: string } };

/** Returns a Denial when the active org's plan doesn't permit another
 *  invitation, or `null` to let Better Auth's handler proceed. Falls
 *  through to `null` on lookup errors — Better Auth surfaces its own
 *  401 if there's no session, and a transient DB hiccup shouldn't
 *  false-deny a legitimate invitation. */
export async function maybeDenyInviteForPlan(
  auth: Auth,
  request: Request,
  getOrgPlan: (orgId: string) => Promise<InvitationPlan>,
  /** Members + unexpired pending invitations — pending invites count
   *  toward the cap so an admin can't race the acceptance (issuing 15
   *  invitations in rapid succession on a Team plan shouldn't smuggle 15
   *  seats in). An expired one can't be accepted, so it holds no seat. */
  countOrgSeats: (orgId: string) => Promise<number>,
): Promise<Denial | null> {
  let orgId: string | null | undefined;
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    orgId = session?.session?.activeOrganizationId;
  } catch (err) {
    console.error("plan-gate: session lookup failed", { err });
    return { status: 503, body: { error: "Plan check unavailable" } };
  }
  if (!orgId) return null;

  const plan = await getOrgPlan(orgId).catch((err) => {
    console.error("plan-gate: getOrgPlan failed", { orgId, err });
    return null;
  });
  if (plan === null) {
    return { status: 503, body: { error: "Plan check unavailable" } };
  }
  if (plan === "individual") {
    return { status: 403, body: { error: INVITE_DENIED_INDIVIDUAL } };
  }

  if (plan === "per-seat-team") return null;
  const total = await countOrgSeats(orgId).catch((err) => {
    console.error("plan-gate: countOrgSeats failed", { orgId, err });
    return null;
  });
  if (total === null) {
    return { status: 503, body: { error: "Plan check unavailable" } };
  }
  if (total !== null && total >= TEAM_PLAN_MEMBER_CAP) {
    return { status: 403, body: { error: INVITE_DENIED_TEAM_CAP } };
  }
  return null;
}
