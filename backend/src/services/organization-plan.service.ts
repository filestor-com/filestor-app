import type { OrganizationRepositoryPort } from "./share-ports";
import { isOwnerRole } from "../permissions";
import { AUDIT_ACTIONS } from "./audit.service";
import type { RequestContext } from "./request-context";
import type { UnitOfWork } from "./unit-of-work";

export interface OrganizationPlanRepositoryPort {
  metadata(organizationId: string): Promise<string | null>;
}

/** The plan-change statements, bound to one transaction by
 *  `OrganizationPlanUnitOfWork`. */
export interface OrganizationPlanTransactionPort {
  /** The organization row FOR UPDATE: a member INSERT's foreign-key check
   *  waits on it, so a member count read after it stays exact until commit. */
  lockBillingRow(organizationId: string): Promise<{ metadata: string | null; stripeSubscriptionId: string | null } | null>;
  countMembers(organizationId: string): Promise<number>;
  setMetadata(organizationId: string, metadata: string): Promise<void>;
}
export type OrganizationPlanUnitOfWork = UnitOfWork<{ orgs: OrganizationPlanTransactionPort }>;

export type PlanChangeResult =
  | { kind: "not-owner" }
  | { kind: "stripe-required" }
  | { kind: "members-block-individual" }
  | { kind: "changed"; plan: Plan };

export class OrganizationPlanService {
  constructor(
    private readonly orgs: OrganizationPlanRepositoryPort,
    private readonly planTx: OrganizationPlanUnitOfWork,
    private readonly stripeEnabled: () => boolean,
  ) {}

  async getPlan(organizationId: string): Promise<Plan> {
    return parsePlanMetadata(await this.orgs.metadata(organizationId)) ?? "team";
  }

  async changePlan(ctx: RequestContext, plan: Plan): Promise<PlanChangeResult> {
    if (!isOwnerRole(ctx.member.role)) {
      return { kind: "not-owner" };
    }
    // FIX-6: the member check and the write run in one transaction under the
    // organization row lock, so no member can join between them.
    const result = await this.planTx.run(async ({ orgs }): Promise<PlanChangeResult> => {
      const row = await orgs.lockBillingRow(ctx.organizationId);
      if (this.stripeEnabled() && row?.stripeSubscriptionId) return { kind: "stripe-required" };
      if (plan === "individual" && membersBlockIndividual(await orgs.countMembers(ctx.organizationId))) {
        return { kind: "members-block-individual" };
      }
      await orgs.setMetadata(ctx.organizationId, mergePlanMetadata(row?.metadata, plan));
      return { kind: "changed", plan };
    });
    if (result.kind !== "changed") return result;
    void ctx.audit({
      action: AUDIT_ACTIONS.BillingPlanChange,
      targetType: "subscription",
      targetId: null,
      metadata: { plan, viaStripe: false },
    });
    return result;
  }
}

/** Individual is single-seat: a workspace with any member besides the owner
 *  can't move to it. Members only — pending invitations don't count. Shared
 *  by `PUT /api/organization/plan` and the Stripe plan change
 *  (`changeSubscriptionPlan`); both answer 409 with this message. */
export function membersBlockIndividual(memberCount: number): boolean {
  return memberCount > 1;
}
export const MEMBERS_BLOCK_INDIVIDUAL = "Remove all teammates before downgrading to Individual.";

/** Plans gate feature access. "individual" is a single-seat workspace;
 * "team" permits additional members. */
export type Plan = "individual" | "team";

/** Only legacy and unbilled workspaces retain the fixed invitation cap. */
export const TEAM_PLAN_MEMBER_CAP = 10;
export const INVITE_DENIED_INDIVIDUAL =
  "Inviting members isn't available on the Individual plan. Upgrade to Team to add collaborators.";
export const INVITE_DENIED_TEAM_CAP =
  `Your Team plan is limited to ${TEAM_PLAN_MEMBER_CAP} members. Remove a teammate or cancel a pending invitation before inviting another.`;

export function parsePlanMetadata(metadataJson: string | null | undefined): Plan | null {
  if (!metadataJson) return null;
  try {
    const metadata = JSON.parse(metadataJson);
    if (metadata && (metadata.plan === "individual" || metadata.plan === "team")) {
      return metadata.plan;
    }
  } catch {
    // Malformed metadata falls back to the legacy default at the caller.
  }
  return null;
}

export type InvitationPlan = Plan | "per-seat-team";

export function hasPendingSeatDowngrade(metadata: string | null | undefined): boolean {
  try {
    const value = metadata && JSON.parse(metadata);
    return value?.plan === "team" && value.perSeat === true && typeof value.seatDowngrade === "string";
  } catch {
    return false;
  }
}

export function invitationPlan(metadata: string | null): InvitationPlan {
  try {
    const value = metadata && JSON.parse(metadata);
    if (value?.plan === "individual") return "individual";
    if (value?.plan === "team" && value.perSeat === true) return "per-seat-team";
  } catch {
    // Missing or invalid pricing facts never lift the legacy cap.
  }
  return "team";
}

/** Merge a plan into the organization's metadata while retaining unrelated
 * keys. Malformed/non-object metadata is intentionally replaced from scratch. */
export function mergePlanMetadata(
  metadataJson: string | null | undefined,
  plan: Plan,
  perSeat?: boolean,
): string {
  let metadata: Record<string, unknown> = {};
  if (metadataJson) {
    try {
      const parsed = JSON.parse(metadataJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        metadata = parsed as Record<string, unknown>;
      }
    } catch {
      // Preserve the existing fallback: rebuild malformed metadata.
    }
  }
  metadata.plan = plan;
  if (perSeat === true) metadata.perSeat = true;
  if (perSeat === false) delete metadata.perSeat;
  if (plan === "individual" || perSeat === false) delete metadata.seatDowngrade;
  return JSON.stringify(metadata);
}

/** New organizations without explicit metadata remain Team for backward
 * compatibility. */
export async function getOrgPlan(
  deps: { orgs: OrganizationRepositoryPort },
  organizationId: string,
): Promise<Plan> {
  const metadata = await deps.orgs.metadata(organizationId);
  return parsePlanMetadata(metadata) ?? "team";
}
