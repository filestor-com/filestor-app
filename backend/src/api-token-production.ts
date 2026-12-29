import { makeAuthServiceDeps } from "./db/auth-deps";
import type { SessionOrganizationDeletionService } from "./services/session-organization-deletion.service";
/** Production API-token composition (docs/design/api-token-production-composition.md).
 *
 * The one place that binds Better Auth, the C/1 access policy, D/5 issuance
 * (with the J/4.3 approval routes) and the J/4.2 action-proof gate to their
 * Drizzle ports. index.ts calls `composeApiTokenProduction`; the shared test
 * composition (tests/helpers/real-app-deps.ts, the protocol app) builds the
 * same port sets through the factories below, so the two cannot drift.
 *
 * The operator switch is read once, at boot. Off (the default), this builds
 * exactly what index.ts built before: one plain Better Auth instance, its auth
 * handler and a disabled policy. No issuance or approval route is mounted and
 * no action-proof gate exists. On, both compositions are built and live. */
import { appBaseUrl, authBaseUrl, createAuth, isAuthEnabled, type Auth } from "./auth";
import type { SubscriptionGateDeps } from "./auth/plugins/subscription-required-hook";
import type { getDb } from "./db/database";
import {
  composeApiTokenManagement,
  type ApiTokenActionApprovalCompositionPorts,
  type ApiTokenManagementCompositionPorts,
} from "./api-token-management";
import { composeApiTokenActionProof, type ApiTokenActionProofCompositionPorts } from "./api-token-action-proof";
import { DrizzleApiTokenRepository, DrizzleApiTokenUnitOfWork } from "./db/repositories/api-token.repository";
import { DrizzleApiTokenAdmissionUnitOfWork, DrizzleApiTokenManagementRepository } from "./db/repositories/api-token-management.repository";
import { DrizzleAuthProvenanceUnitOfWork } from "./db/repositories/api-token-auth-provenance.repository";
import { DrizzleApiTokenIssuanceUnitOfWork } from "./db/repositories/api-token-issuance.repository";
import { DrizzleApiTokenRateBudgetRepository } from "./db/repositories/api-token-rate-budget.repository";
import { DrizzleSecurityAuditRepository } from "./db/repositories/security-audit.repository";
import { DrizzleApiTokenPrincipalRepository } from "./db/repositories/api-token-principal.repository";
import {
  DrizzleApiTokenActionApprovalReadRepository,
  DrizzleApiTokenActionBoundDeleteUnitOfWork,
  DrizzleApiTokenActionProofUnitOfWork,
  DrizzleApiTokenActionRequestReadRepository,
} from "./db/repositories/api-token-action-proof.repository";
import { createAuthHandler } from "./middleware/auth-handler";
import type { AuthHandlerDeps } from "./middleware/auth-handler";
import type { AuthRequestHandler } from "./middleware/signup-email-handler";
import type { ApiTokenManagementHttp } from "./middleware/api-token-management-adapter";
import type { ApiTokenActionProofHttp } from "./middleware/api-token-action-proof-http";
import { ApiTokenCrypto } from "./security/api-token-crypto";
import { ApiTokenAccessPolicyService } from "./services/api-token-access-policy.service";
import { ApiTokenPrincipalService } from "./services/api-token-principal.service";
import { ApiTokenService } from "./services/api-token.service";
import type { ApiTokenActionAuditPort } from "./services/api-token-action-gate.service";
import type { AuditService } from "./services/audit.service";
import { RequestBillingService } from "./services/request-billing.service";
import type { RequestBillingPort } from "./services/request-billing-ports";
import type { SecurityAuditRetentionPort } from "./services/security-audit-ports";
import type { PasswordResetRecoveryAuditPort } from "./services/password-reset-recovery-ports";
import { isStripeEnabled } from "./services/stripe-shared.service";

type Database = ReturnType<typeof getDb>;

/** The operator kill switch: only the literal value `true`, and only while
 *  session authentication is enabled. Read once by the composition root. */
export function apiTokensEnabledFromEnv(): boolean {
  return process.env.FILESTOR_API_TOKENS_ENABLED === "true" && isAuthEnabled();
}

export interface ApiTokenProductionConfig {
  /** Exact frontend origin: the Origin every token mutation must carry, and
   *  the origin of the fixed review and MFA destinations. */
  appOrigin: string;
  /** Exact public Better Auth origin (its OAuth callbacks). */
  authOrigin: string;
  /** Secure cookies and https-only origins. */
  production: boolean;
}

const exactOrigin = (value: string, production: boolean): boolean => {
  try {
    const url = new URL(value);
    const loopbackDev = !production && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url.origin === value && (url.protocol === "https:" || loopbackDev);
  } catch {
    return false;
  }
};

/** Reads the existing deployment variables; throws a boot error naming the
 *  variable when the flag is on but the configuration cannot be enforced. */
export function apiTokenProductionConfigFromEnv(): ApiTokenProductionConfig {
  const nodeProduction = process.env.NODE_ENV === "production";
  const appOrigin = appBaseUrl(), authOrigin = authBaseUrl();
  const required = nodeProduction ? "an https origin" : "an https or loopback http origin";
  if (!exactOrigin(appOrigin, nodeProduction)) {
    throw new Error(`FILESTOR_API_TOKENS_ENABLED=true requires APP_URL to be ${required} with no path`);
  }
  if (!exactOrigin(authOrigin, nodeProduction)) {
    throw new Error(`FILESTOR_API_TOKENS_ENABLED=true requires BETTER_AUTH_URL to be ${required} with no path`);
  }
  // Secure token cookies whenever the frontend is https, even if NODE_ENV is
  // not `production` (for example a staging deployment).
  const production = nodeProduction || appOrigin.startsWith("https:");
  return { appOrigin, authOrigin, production };
}

/** D/5 issuance and lifecycle ports on the primary database. */
export function apiTokenManagementPorts(database: Database, retention: SecurityAuditRetentionPort): ApiTokenManagementCompositionPorts {
  return {
    metadata: new DrizzleApiTokenRepository(database), lifecycle: new DrizzleApiTokenUnitOfWork(database),
    management: new DrizzleApiTokenManagementRepository(database), admission: new DrizzleApiTokenAdmissionUnitOfWork(database),
    provenance: new DrizzleAuthProvenanceUnitOfWork(database), issuance: new DrizzleApiTokenIssuanceUnitOfWork(database),
    budget: new DrizzleApiTokenRateBudgetRepository(database), securityAudit: new DrizzleSecurityAuditRepository(database), retention,
  };
}

/** J/4.3 browser approval ports (mounted inside the D/5 composition). */
export function apiTokenActionApprovalPorts(database: Database): ApiTokenActionApprovalCompositionPorts {
  return {
    requests: new DrizzleApiTokenActionProofUnitOfWork(database), reads: new DrizzleApiTokenActionRequestReadRepository(database),
    approvals: new DrizzleApiTokenActionApprovalReadRepository(database),
  };
}

/** J/4.2 gate ports; `audit` is the B/4 account sink, never the org log. */
export function apiTokenActionProofPorts(database: Database, audit: ApiTokenActionAuditPort): ApiTokenActionProofCompositionPorts {
  return {
    requests: new DrizzleApiTokenActionProofUnitOfWork(database), reads: new DrizzleApiTokenActionRequestReadRepository(database),
    budget: new DrizzleApiTokenRateBudgetRepository(database), audit, boundDeletes: new DrizzleApiTokenActionBoundDeleteUnitOfWork(database),
  };
}

/** C/1 policy with the B/3 resolver, the request billing gate and the FIX-2
 *  last-use recorder. */
export function createApiTokenAccessPolicy(enabled: boolean, database: Database, billing: RequestBillingPort): ApiTokenAccessPolicyService {
  const clock = { now: () => new Date() };
  return new ApiTokenAccessPolicyService(
    enabled,
    new ApiTokenPrincipalService(new DrizzleApiTokenPrincipalRepository(database), new ApiTokenCrypto(), clock),
    new RequestBillingService(billing),
    new ApiTokenService(new DrizzleApiTokenRepository(database), new DrizzleApiTokenUnitOfWork(database), clock),
  );
}

export interface ApiTokenProductionInput {
  database: Database;
  /** The captured operator switch (`apiTokensEnabledFromEnv()` in index.ts). */
  enabled: boolean;
  /** Required when enabled; index.ts reads it at boot only when enabled. */
  config: ApiTokenProductionConfig | null;
  subscriptionGate: SubscriptionGateDeps;
  sessionOrganizationDeletion?: SessionOrganizationDeletionService;
  /** Org audit log for the auth handler and the account-sink retention. */
  auditService: AuditService;
  authAudit: AuthHandlerDeps;
  /** The B/4 account sink for J/4 gate events. */
  securityAudit: ApiTokenActionAuditPort;
  /** The B/4 account sink for J/5's reset revoke-all (recovery actor). Wired
   *  whether or not the switch is on: the reset endpoint always exists. */
  passwordResetAudit: PasswordResetRecoveryAuditPort;
  billing: RequestBillingPort;
  /** The configured custom-hostname provider's CNAME target, or null. */
  customDomainCnameTarget: string | null;
}

export interface ApiTokenProductionComposition {
  auth: Auth;
  handleAuth: AuthRequestHandler;
  apiTokenPolicy: ApiTokenAccessPolicyService;
  /** Present only when the switch is on. */
  apiTokenManagement?: ApiTokenManagementHttp;
  /** Present only when the switch is on. */
  apiTokenActionProof?: ApiTokenActionProofHttp;
}

export async function composeApiTokenProduction(input: ApiTokenProductionInput): Promise<ApiTokenProductionComposition> {
  const { database, auditService, authAudit, subscriptionGate, passwordResetAudit, sessionOrganizationDeletion } = input;
  const authServices = makeAuthServiceDeps(database, passwordResetAudit);
  if (!input.enabled) {
    const auth = createAuth({ subscriptionGate, ...authServices, sessionOrganizationDeletion });
    return { auth, handleAuth: createAuthHandler(auth, auditService, authAudit),
      apiTokenPolicy: createApiTokenAccessPolicy(false, database, input.billing) };
  }
  const config = input.config;
  if (!config) throw new Error("FILESTOR_API_TOKENS_ENABLED=true requires the API-token configuration");
  const management = await composeApiTokenManagement({
    ports: apiTokenManagementPorts(database, auditService),
    actionApproval: apiTokenActionApprovalPorts(database),
    makeAuth: (apiTokenIssuance) => createAuth({ subscriptionGate, apiTokenIssuance, ...authServices, sessionOrganizationDeletion }),
    handleAuth: (auth, dispatch) => createAuthHandler(auth, auditService, authAudit, dispatch),
    options: { origin: config.appOrigin, authOrigin: config.authOrigin, production: config.production,
      reviewUrl: `${config.appOrigin}/account/api-tokens/review`, mfaUrl: `${config.appOrigin}/login?mfa=required` },
    stripeEnabled: isStripeEnabled,
  });
  // Keys are derived from the same Better Auth secret the issuance side uses.
  const secret = (await management.auth.$context).secret;
  const apiTokenActionProof = composeApiTokenActionProof({
    ports: apiTokenActionProofPorts(database, input.securityAudit), secret,
    customDomainCnameTarget: input.customDomainCnameTarget,
  });
  return {
    auth: management.auth, handleAuth: management.handleAuth,
    apiTokenPolicy: createApiTokenAccessPolicy(true, database, input.billing),
    apiTokenManagement: management.http, apiTokenActionProof,
  };
}
