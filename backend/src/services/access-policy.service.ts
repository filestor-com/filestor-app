// File-write access policy, moved out of permissions.ts (which keeps the
// pure role predicates): billing gate → org role. Keeping it in the
// service layer means use-case services (files, shares, publish link
// policy) share one implementation instead of re-deriving it.
import { hasPermission } from "../permissions";

/** Injected billing write-gate — bound to stripe.service's
 *  `isOrgWriteBlockedByBilling` at the composition root so this module
 *  never reaches for the DB itself. */
export type BillingWriteGate = (
  organizationId: string,
) => Promise<{ blocked: boolean; reason: string | null }>;

/**
 * Returns true if the member may perform `files:write` actions. Write
 * access is decided by org role alone (editor/admin/owner): group ACL
 * grants never elevate a viewer to write — they only scope what viewers
 * can READ on restricted roots (AclService.canReadPath /
 * getReadableScopes). Because nothing here depends on the path, one check
 * covers a whole multi-path operation.
 *
 * Also enforces the workspace's billing state when Stripe is enabled: an
 * org whose subscription is past_due / unpaid / canceled / incomplete_expired
 * loses write access org-wide until the owner updates billing. The request
 * pipeline already resolved that verdict when `billingAuthorized` is true.
 */
export async function canWriteFiles(
  member: { role: string },
  organizationId: string,
  billingWriteGate: BillingWriteGate,
  billingAuthorized = false,
): Promise<boolean> {
  if (!billingAuthorized) {
    const billing = await billingWriteGate(organizationId);
    if (billing.blocked) return false;
  }
  return hasPermission(member.role, { files: ["write"] });
}
