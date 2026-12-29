import { API_TOKEN_INTENT_LIMITS, requireApiTokenWindowLimits, type ApiTokenWindowLimits } from "./services/api-token-intent-ports";
import { requireApiTokenIntentOrigin } from "./middleware/api-token-intent-csrf";
import { SecurityAuditService } from "./services/security-audit.service";
import type { SecurityAuditRepositoryPort, SecurityAuditRetentionPort } from "./services/security-audit-ports";
/** Explicit composition factory. Production reaches it only through
 * `composeApiTokenProduction` (api-token-production.ts), and only while
 * FILESTOR_API_TOKENS_ENABLED is on (docs/design/api-token-production-composition.md).
 * Tests exercise this same factory with real or synthetic service-owned ports. */
import type { Auth, ApiTokenAuthComposition } from "./auth";
import { ApiTokenAuthProvenanceAdapter } from "./auth/api-token-auth-provenance";
import { ApiTokenIssuanceCompletionAdapter } from "./auth/api-token-issuance-completion";
import { ApiTokenAuthProvenanceService } from "./services/api-token-auth-provenance.service";
import { ApiTokenIssuanceService } from "./services/api-token-issuance.service";
import { ApiTokenIssuancePolicy } from "./services/api-token-issuance-policy.service";
import { ApiTokenManagementService } from "./services/api-token-management.service";
import { ApiTokenRateBudgetService, type ApiTokenBudgetRepositoryPort } from "./services/api-token-rate-budget.service";
import { ApiTokenMintService, ApiTokenService } from "./services/api-token.service";
import { ApiTokenIntentCrypto } from "./security/api-token-intent-crypto";
import { ApiTokenCrypto } from "./security/api-token-crypto";
import { AuthProvenanceDigest } from "./security/api-token-auth-provenance-crypto";
import { ApiTokenManagementCrypto } from "./security/api-token-management-crypto";
import { ApiTokenManagementHttp, type ApiTokenManagementHttpOptions } from "./middleware/api-token-management-adapter";
import { presentApiToken, presentApiTokenActionProgress, presentApiTokenActionReview, presentApiTokenReview } from "./routes/presenters/api-tokens.presenter";
import { presentActionApproval, presentActionProofStatus } from "./routes/presenters/api-token-action-proof.presenter";
import { ApiTokenActionApprovalHttp } from "./middleware/api-token-action-approval-http";
import { ApiTokenActionApprovalService } from "./services/api-token-action-approval.service";
import { ApiTokenActionProofService } from "./services/api-token-action-proof.service";
import { ApiTokenActionProofCrypto } from "./security/api-token-action-proof-crypto";
import type { ApiTokenActionApprovalReadPort, ApiTokenActionProofUnitOfWork, ApiTokenActionRequestReadPort } from "./services/api-token-action-proof-ports";
import type { ApiTokenMetadataRepositoryPort, ApiTokenLifecycleUnitOfWork } from "./services/api-token-lifecycle-ports";
import type { AuthProvenanceUnitOfWork } from "./services/api-token-auth-provenance-ports";
import type { ApiTokenIssuanceUnitOfWork } from "./services/api-token-issuance-ports";
import type { ApiTokenAdmissionUnitOfWork, ApiTokenManagementReadPort } from "./services/api-token-management-ports";
export interface ApiTokenManagementCompositionPorts {
  securityAudit: SecurityAuditRepositoryPort; retention: SecurityAuditRetentionPort;
  metadata: ApiTokenMetadataRepositoryPort; lifecycle: ApiTokenLifecycleUnitOfWork;
  admission: ApiTokenAdmissionUnitOfWork; management: ApiTokenManagementReadPort;
  provenance: AuthProvenanceUnitOfWork; issuance: ApiTokenIssuanceUnitOfWork; budget: ApiTokenBudgetRepositoryPort;
}
/** J/4.3 browser approval ports (§5.4). Supplying them mounts the session
 *  approval routes inside this same optional composition. */
export interface ApiTokenActionApprovalCompositionPorts {
  requests: ApiTokenActionProofUnitOfWork; reads: ApiTokenActionRequestReadPort; approvals: ApiTokenActionApprovalReadPort;
}
export async function composeApiTokenManagement(input: {
  ports: ApiTokenManagementCompositionPorts;
  actionApproval?: ApiTokenActionApprovalCompositionPorts;
  makeAuth: (composition: ApiTokenAuthComposition) => Auth | Promise<Auth>;
  handleAuth: (auth: Auth, dispatch?: (request: Request) => Promise<Response>) => (request: Request) => Promise<Response>;
  options: ApiTokenManagementHttpOptions & { authOrigin: string; reviewUrl: string; mfaUrl: string };
  stripeEnabled?: () => boolean;
  /** Test-fixture composition only (the browser prerequisite's `fixture-short`
   *  window, docs/design/ci-api-token-browser-window.md). Production
   *  composition (api-token-production.ts) never passes it, and nothing reads it
   *  from the environment. Shorter-or-equal to the shipped limits only. */
  intentLimits?: ApiTokenWindowLimits;
}) {
  const limits = requireApiTokenWindowLimits(input.intentLimits ?? API_TOKEN_INTENT_LIMITS);
  requireApiTokenIntentOrigin(new Headers({ origin: input.options.origin }), input.options.origin, input.options.production);
  const review = new URL(input.options.reviewUrl), mfa = new URL(input.options.mfaUrl);
  if (review.origin !== input.options.origin || mfa.origin !== input.options.origin
    || review.pathname !== "/account/api-tokens/review" || review.search || review.hash
    || mfa.pathname !== "/login" || mfa.search !== "?mfa=required" || mfa.hash) throw new Error("Fixed same-origin token review destinations required");
  let provenance: ApiTokenAuthProvenanceAdapter | undefined, completion: ApiTokenIssuanceCompletionAdapter | undefined;
  const auth = await input.makeAuth({ provenance: () => provenance, completion: () => completion });
  const context = await auth.$context, crypto = new ApiTokenIntentCrypto(), digest = new AuthProvenanceDigest();
  const signed = new ApiTokenManagementCrypto(context.secret), clock = { now: () => new Date() };
  const policy = new ApiTokenIssuancePolicy(input.stripeEnabled);
  const issuance = new ApiTokenIssuanceService(input.ports.issuance, crypto, policy, undefined, limits);
  provenance = new ApiTokenAuthProvenanceAdapter(new ApiTokenAuthProvenanceService(input.ports.provenance, crypto, digest, undefined, limits),
    { review: input.options.reviewUrl, mfa: input.options.mfaUrl });
  const handleAuth = input.handleAuth(auth);
  completion = new ApiTokenIssuanceCompletionAdapter(provenance, issuance, { handler: request => auth.handler(request), $context: auth.$context },
    { authOrigin: input.options.authOrigin, review: input.options.reviewUrl });
  const audit = new SecurityAuditService(input.ports.securityAudit, input.ports.retention, clock);
  const management = new ApiTokenManagementService(input.ports.management, input.ports.admission, crypto, digest, policy, {
    tokens: new ApiTokenService(input.ports.metadata, input.ports.lifecycle, clock), mint: new ApiTokenMintService(issuance, new ApiTokenCrypto(), clock),
    audit,
  }, undefined, limits);
  const budget = new ApiTokenRateBudgetService(input.ports.budget, signed);
  const approval = input.actionApproval;
  const actionApproval = approval ? new ApiTokenActionApprovalHttp(auth, new ApiTokenActionApprovalService(input.ports.admission, crypto, issuance,
    new ApiTokenActionProofService(approval.requests, new ApiTokenActionProofCrypto(context.secret), budget, approval.reads), approval.approvals, audit),
  management, budget, signed, input.options, { approval: presentActionApproval, status: presentActionProofStatus, progress: presentApiTokenActionProgress })
    : undefined;
  const http = new ApiTokenManagementHttp(auth, management,
    completion, budget, signed, digest, input.options,
    { metadata: presentApiToken, review: presentApiTokenReview, actionReview: presentApiTokenActionReview },
    (request, dispatch) => input.handleAuth(auth, dispatch)(request), actionApproval);
  return { auth, handleAuth, http };
}
