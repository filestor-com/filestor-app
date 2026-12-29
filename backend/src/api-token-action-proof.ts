/** Optional J/4 action-proof composition (§9). Production reaches it only
 * through `composeApiTokenProduction` (api-token-production.ts), and only while
 * FILESTOR_API_TOKENS_ENABLED is on; without it every proof-required route keeps
 * the bare ACTION_REAUTH_REQUIRED refusal. Tests exercise this same factory with
 * real or synthetic service-owned ports. */
import { ApiTokenActionProofCrypto } from "./security/api-token-action-proof-crypto";
import { ApiTokenManagementCrypto } from "./security/api-token-management-crypto";
import { ApiTokenActionGateService, type ApiTokenActionAuditPort } from "./services/api-token-action-gate.service";
import { ApiTokenActionProofService } from "./services/api-token-action-proof.service";
import { ApiTokenActionDisplayFactsEvaluator } from "./services/api-token-action-display-facts.service";
import type { ApiTokenActionBoundDeleteUnitOfWork, ApiTokenActionProofUnitOfWork, ApiTokenActionRequestReadPort } from "./services/api-token-action-proof-ports";
import { ApiTokenRateBudgetService, type ApiTokenBudgetRepositoryPort } from "./services/api-token-rate-budget.service";
import { ApiTokenActionProofHttp } from "./middleware/api-token-action-proof-http";
import { presentActionDisplay, presentActionProofContinuation } from "./routes/presenters/api-token-action-proof.presenter";

export interface ApiTokenActionProofCompositionPorts {
  readonly requests: ApiTokenActionProofUnitOfWork;
  readonly reads: ApiTokenActionRequestReadPort;
  readonly budget: ApiTokenBudgetRepositoryPort;
  /** Handler-time bound deletes of the three cascading operations (A.11). */
  readonly boundDeletes: ApiTokenActionBoundDeleteUnitOfWork;
  /** The B/4 account sink only; never the org audit log. */
  readonly audit: ApiTokenActionAuditPort;
}

export function composeApiTokenActionProof(input: {
  ports: ApiTokenActionProofCompositionPorts;
  /** The existing Better Auth secret: keys are derived, none is persisted. */
  secret: string;
  now?: () => Date;
  /** J/4.6: the configured custom-hostname provider's CNAME target
   *  (`customHostnameProvider?.cnameTarget ?? null`), so routability in the
   *  account displays is decided in the service, never in the repository or
   *  the presenter (decision 45). */
  customDomainCnameTarget?: string | null;
}): ApiTokenActionProofHttp {
  const crypto = new ApiTokenActionProofCrypto(input.secret);
  const budget = new ApiTokenRateBudgetService(input.ports.budget, new ApiTokenManagementCrypto(input.secret));
  const facts = new ApiTokenActionDisplayFactsEvaluator(input.customDomainCnameTarget ?? null);
  const proofs = new ApiTokenActionProofService(input.ports.requests, crypto, budget, input.ports.reads, input.now, facts);
  return new ApiTokenActionProofHttp(new ApiTokenActionGateService(proofs, crypto, input.ports.audit, presentActionDisplay, input.ports.boundDeletes),
    presentActionProofContinuation);
}
