import {
  API_TOKEN_ISSUABLE_ACCOUNT_SCOPES, API_TOKEN_ISSUABLE_PLATFORM_SCOPES, API_TOKEN_ISSUABLE_WORKSPACE_SCOPES, API_TOKEN_PLATFORM_LIMITS,
  isApiTokenPlatformScope,
} from "../../shared/src/api-tokens";
import type { ApiTokenIssuanceFacts, ApiTokenIssuancePolicyPort } from "./api-token-issuance-ports";
import type { ApiTokenMintSelection } from "./api-token-lifecycle-ports";
import type { ApiTokenScope } from "./api-token-ports";
import { parsePlanMetadata } from "./organization-plan.service";
import { ApiTokenIntentError } from "./api-token-intent.service";
import { isStripeEnabled, orgBillingRequiresSubscription } from "./stripe.service";

// Source-implemented usable capabilities, deliberately narrower than the closed
// scope vocabulary. agents:manage currently has no executable operation without
// a separate action-proof adapter. The auth-admin family and unreviewed
// account families stay unavailable until their own adapters and live policies
// exist. Reviewed account grants act only as the token's own user, so the
// workspace role neither grants nor withholds them (minimum rank 0). K/1a
// platform grants also ignore the workspace role (decision 2), but are
// admitted only through the platform branch below.
const AVAILABLE = new Map<ApiTokenScope, number>([
  ...Object.entries(API_TOKEN_ISSUABLE_WORKSPACE_SCOPES) as [ApiTokenScope, number][],
  ...API_TOKEN_ISSUABLE_ACCOUNT_SCOPES.map(scope => [scope, 0] as [ApiTokenScope, number]),
  ...API_TOKEN_ISSUABLE_PLATFORM_SCOPES.map(scope => [scope, 0] as [ApiTokenScope, number]),
]);
const ISSUABLE_PLATFORM = new Set<string>(API_TOKEN_ISSUABLE_PLATFORM_SCOPES);
const RANK = new Map([["viewer", 0], ["editor", 1], ["admin", 2], ["owner", 3]]);

/** No provider calls or globally wired reader: checks the exact primary org
 * snapshot reserved by D/4. Empty scopes remain valid and grant no resource access (the explicit principal diagnostic is separate). */
export class ApiTokenIssuancePolicy implements ApiTokenIssuancePolicyPort {
  constructor(private readonly stripeEnabled = isStripeEnabled) {}
  require(selection: ApiTokenMintSelection, facts: ApiTokenIssuanceFacts, at: Date): void {
    if (!Array.isArray(selection.scopes)) throw new ApiTokenIntentError();
    const team = parsePlanMetadata(facts.organization.metadata ?? null) !== "individual";
    const granted = selection.scopes.includes("context:team:read");
    if (granted && !team) throw new ApiTokenIntentError();
    if (team && facts.context?.mode === "required" && !granted &&
      selection.scopes.some(scope => /^(files|issues|boards):/.test(scope))) throw new ApiTokenIntentError();
    const rank = RANK.get(facts.member.role);
    if (rank === undefined || !Array.isArray(selection.scopes) || new Set(selection.scopes).size !== selection.scopes.length
      || selection.scopes.some(scope => !AVAILABLE.has(scope) || rank < AVAILABLE.get(scope)!)) throw new ApiTokenIntentError();
    if (selection.scopes.some(isApiTokenPlatformScope)) requirePlatformIssuance(selection, facts, at);
    // Issuance still requires strict billing of the bound workspace, for
    // platform selections too (K/1 §5.2).
    if (this.stripeEnabled() && orgBillingRequiresSubscription(facts.organization)) throw new ApiTokenIntentError();
  }
}

/** K/1a platform branch (§5.3, decisions 3, 4, 12 and 16) over the primary
 * facts read under D/4's owner/member/session locks, at intent admission and
 * again at mint: the stored `appRole` (never the FILESTOR_APP_ADMINS email
 * fallback), enrolled MFA, a non-impersonated session, platform-only scopes
 * and at most 7 days of lifetime from `at`. Issuance is not authority: every
 * request re-checks `isTokenPlatformAdmin`. */
function requirePlatformIssuance(selection: ApiTokenMintSelection, facts: ApiTokenIssuanceFacts, at: Date): void {
  const expiresAt = selection.expiresAt;
  if (!selection.scopes.every(scope => ISSUABLE_PLATFORM.has(scope))
    || facts.user.appRole !== "app_admin" || facts.user.mfaRequired !== true || facts.session.impersonatedBy !== null
    || !(at instanceof Date) || !Number.isFinite(at.getTime()) || !(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime())
    || expiresAt.getTime() - at.getTime() > API_TOKEN_PLATFORM_LIMITS.maximumLifetimeMs) throw new ApiTokenIntentError();
}

/** Both admission and mint read these facts under the bound organization's shared lock. */
export function contextPreview(facts: ApiTokenIssuanceFacts) {
  const plan = parsePlanMetadata(facts.organization.metadata ?? null) ?? "team";
  return facts.context || plan === "individual"
    ? JSON.stringify([facts.organization.id, plan, facts.context?.databaseId, facts.context?.policyRevision])
    : undefined; // Existing selection format for unconfigured Team workspaces.
}
