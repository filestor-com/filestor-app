import { createTeamContextRoutes } from "./routes/team-context.routes";
import type { TeamContextService } from "./services/team-context.service";
import type { ContextDeliveryService } from "./services/context-delivery.service";
import { createAgentContextRoutes } from "./routes/agent-context.routes";
import type { AgentContextService } from "./services/agent-context.service";
import type { AuthConfig } from "@filestor/shared/contracts";
import { PublicShareService } from "./services/shares.service";
import { SetupInitializationService } from "./services/setup-initialization.service";
import { BetterAuthSetupSession } from "./middleware/setup-auth";
import { OrganizationPlanService } from "./services/organization-plan.service";
import { isStripeEnabled } from "./services/stripe-shared.service";
import { protectBillingHandoffRegistrations } from "./middleware/billing-handoff-registration";
import { BillingMutationService } from "./services/billing-mutation.service";
import { BillingHandoffService } from "./services/billing-handoff.service";
import { createPrincipalRoutes } from './routes/principal.routes';
import { createOrganizationReadRoutes } from './routes/organization-read.routes';
import type { PrincipalReadService } from './services/principal-read.service';
import type { OrganizationReadService } from './services/organization-read.service';
import { createAccountReadRoutes } from './routes/account-read.routes';
import type { AccountReadService } from './services/account-read.service';
import { createApiTokenSelfRoutes } from './routes/api-token-self.routes';
import { createAccountOrganizationRoutes } from './routes/account-organization.routes';
import { createOrganizationMutationRoutes } from './routes/organization-mutation.routes';
import type { OrganizationMutationService } from './services/organization-mutation.service';
import type { OrganizationInvitationService } from './services/organization-invitation.service';
import type { AccountMembershipService } from './services/account-membership.service';
import type { AccountOrganizationService } from './services/account-organization.service';
import type { ApiTokenSelfService } from './services/api-token-self.service';
import { createAccountSessionRoutes } from './routes/account-session.routes';
import type { AccountSessionService } from './services/account-session.service';
import { createApiTokenRoutes } from "./routes/api-tokens.routes";
import { createApiTokenActionProofRoutes } from "./routes/api-token-action-proof.routes";
import type { ApiTokenActionProofHttp } from "./middleware/api-token-action-proof-http";
import { sessionAuthCookieNames } from "./middleware/api-token-credentials";
import { ApiTokenAccessPolicyService, type ApiTokenRoutePolicy } from "./services/api-token-access-policy.service";
import { apiTokenUnavailable, createApiTokenBoundary, collectApiTokenRoutePolicies } from "./middleware/api-token-boundary";
// The fully-wired Elysia application, extracted from index.ts so tests
// can build the real app without running boot side effects (DB init,
// migrations, retention/versioning sweeps, .listen). The entry point
// reduces to: init → build deps → createApp → listen.
//
// Mount order is load-bearing and preserved verbatim from the entry
// point: public surface, then the /api/auth/* pipeline (whose
// invite-member plan gate, signup-token gate, and callback dispatch
// must precede the catch-all), then protected routes.
//
// The domain-error plugin is the one exception to "order preserved":
// it mounts FIRST. Elysia 1.4 applies a plugin's `onError({as:"global"})`
// only to routes registered after the `.use()`, so riding on the first
// createAuthPlugin (inside createOrganizationRoutes) left health/config,
// setup, and invitation uncovered, and every bare public factory mapped
// only by position.
import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { isAuthEnabled, isGoogleAuthEnabled } from "./auth";
import { applySecurityHeaders, getMaxUploadBytes, normalizeForwardedFor, recordSocketPeer } from "./security";
import {
  mountAuthPipeline,
  type AuthPipelineDeps,
} from "./middleware/auth-pipeline";
import { createDomainErrorPlugin } from "./middleware/domain-errors";
import { createSetupRoutes } from "./routes/setup.routes";
import { createInvitationRoutes } from "./routes/invitation.routes";
import { createBetterAuthInvitationAccounts } from "./auth/invitation-account-adapter";
import { createOrganizationRoutes } from "./routes/organization.routes";
import { createSignupVerificationRoutes } from "./routes/signup-verification.routes";
import { createStripeRoutes } from "./routes/stripe.routes";
import {
  createPublicShareRoutes,
  createSharesRoutes,
} from "./routes/shares.routes";
import {
  createPublicPublishRoutes,
  createPublishRoutes,
} from "./routes/publish.routes";
import { createRootsRoutes } from "./routes/roots.routes";
import { createFilesRoutes } from "./routes/files.routes";
import { createAdminUserCountsRoutes } from "./routes/admin-user-counts.routes";
import { createSupportRoutes } from "./routes/support.routes";
import type { SupportService } from "./services/support.service";
import { createAdminUserListRoutes } from "./routes/admin-user-list.routes";
import { createAuditRoutes } from "./routes/audit.routes";
import { createSearchRoutes } from "./routes/search.routes";
import { createNotesRoutes } from "./routes/notes.routes";
import { createAgentsRoutes } from "./routes/agents.routes";
import { createAgentWebSocketRoutes } from "./routes/agent-ws.routes";
import { createAgentReleasesRoutes } from "./routes/agent-releases.routes";
import { createGroupsRoutes } from "./routes/groups.routes";
import { createBoardDirectoryRoutes } from "./routes/board-directory.routes";
import { createIssueDatabaseRoutes } from "./routes/issue-databases.routes";
import type { IssueCatalogService } from "./services/issue-catalog.service";
import type { TicketWriteService } from "./services/ticket-write.service";
import type { TicketReadService } from "./services/ticket-read.service";
import { createTicketWriteRoutes } from "./routes/ticket-write.routes";
import { createTicketSuggestionRoutes } from "./routes/ticket-suggestion.routes";
import type { TicketSuggestionService } from "./services/ticket-suggestion.service";
import { createTicketBacklinkRoutes } from "./routes/ticket-backlink.routes";
import type { TicketBacklinkService } from "./services/ticket-backlink.service";
import { createBoardTicketReadRoutes } from "./routes/board-ticket-read.routes";
import type { BoardTicketReadService } from "./services/board-ticket-read.service";
import { createBoardTicketWriteRoutes } from "./routes/board-ticket-write.routes";
import type { BoardTicketWriteService } from "./services/board-ticket-write.service";
import { createTicketListRoutes } from "./routes/ticket-list.routes";
import type { TicketListService } from "./services/ticket-list.service";
import { createTicketLayoutRoutes } from "./routes/ticket-layout.routes";
import type { TicketLayoutService } from "./services/ticket-layout.service";
import { createTicketDiscussionRoutes } from "./routes/ticket-discussion.routes";
import type { TicketDiscussionService } from "./services/ticket-discussion.service";
import { createTicketReadRoutes } from "./routes/ticket-read.routes";
import { createBoardIssueRoutes } from "./routes/board-issues.routes";
import { createBoardIssueWriteRoutes } from "./routes/board-issue-write.routes";
import { createBoardCommentRoutes } from "./routes/board-comments.routes";
import { createBoardWorkRoutes } from "./routes/board-work.routes";
import { createBoardLayoutRoutes } from "./routes/board-layout.routes";
import type { BoardLayoutService } from "./services/board-layout.service";
import type { BoardWorkService } from "./services/board-work.service";
import { createBoardNoteCopyRoutes } from "./routes/board-note-copy.routes";
import type { BoardNoteCopyService } from "./services/board-note-copy.service";
import { createBoardAssetRoutes } from "./routes/board-assets.routes";
import { createBoardGitHubRoutes } from "./routes/board-github.routes";
import type { BoardGitHubConnectService } from "./services/board-github-connect.service";
import type { BoardGitHubAccountService } from "./services/board-github-account.service";
import type { BoardGitHubImportService } from "./services/board-github-import.service";
import { createBoardGitHubImportRoutes } from "./routes/board-github-imports.routes";
import type { BoardPullRequestService } from "./services/board-pull-request.service";
import { createBoardPullRequestRoutes } from "./routes/board-pull-requests.routes";
import type { BoardGitHubWebhookService } from "./services/board-github-webhook.service";
import { createGitHubWebhookRoutes } from "./routes/github-webhook.routes";
import type { BoardAssetUploadService } from "./services/board-asset-upload.service";
import type { AuditService } from "./services/audit.service";
import type { RootService } from "./services/root.service";
import type { AclService } from "./services/acl.service";
import type { FileSystemService } from "./services/filesystem.service";
import type { FilesService } from "./services/files.service";
import type { R2StorageService } from "./services/r2-storage.service";
import type { SearchIndexer } from "./services/search-indexer.service";
import type { SearchService } from "./services/search.service";
import type { NotesIndexService } from "./services/notes-index.service";
import type { AgentService } from "./services/agent.service";
import type { AgentTunnelService } from "./services/agent-tunnel.service";
import type { AdminUserCountsService } from "./services/admin-user-counts.service";
import type { AdminUserListService } from "./services/admin-user-list.service";
import type { AgentReleaseService } from "./services/agent-release.service";
import type { GroupService } from "./services/group.service";
import type { BoardService } from "./services/board.service";
import type { BoardIssueService } from "./services/board-issue.service";
import type { BoardIssueWriteService } from "./services/board-issue-write.service";
import type { BoardCommentService } from "./services/board-comment.service";
import type { SharesService } from "./services/shares.service";
import type { PublishService } from "./services/publish.service";
import type { AuthPluginDeps } from "./middleware/auth-macro";
import type { BillingWriteGate } from "./services/access-policy.service";
import type { OrganizationRepositoryPort } from "./services/share-ports";
import type { BillingRepository, OrgUnitOfWork } from "./services/billing-ports";
import type { OwnershipTransferService } from "./services/ownership-transfer.service";

/** Response headers a cross-origin browser client may read (FIX-18,
 *  docs/design/fix-18-cors-expose-headers.md). A fixed list: @elysiajs/cors
 *  defaults `exposeHeaders` to the request's own header names, which echoed
 *  `authorization` and `cookie` back. Content-Type and Content-Length are
 *  already CORS-safelisted. */
export const CORS_EXPOSED_HEADERS = ["Content-Disposition", "Retry-After", "Idempotency-Replayed", "WWW-Authenticate"] as const;

export interface AppDeps extends AuthPipelineDeps {
  principalReadService?: PrincipalReadService;
  organizationReadService?: OrganizationReadService;
  accountReadService?: AccountReadService;
  /** J/3 token-native self/owned-token lifecycle. Mounted unconditionally (PAT
   *  only, denied while the kill switch is off); independent of issuance. */
  apiTokenSelfService?: ApiTokenSelfService;
  /** F/3 token-native own-account organization directory, slug check and
   *  create. Mounted unconditionally (PAT only, denied while the kill switch
   *  is off); independent of issuance. */
  accountOrganizationService?: AccountOrganizationService;
  /** F/2a token-native bound-organization update and own-membership leave
   *  (docs/design/api-token-organization-mutations.md). Mounted
   *  unconditionally (PAT only, denied while the kill switch is off). */
  organizationMutationService?: OrganizationMutationService;
  accountMembershipService?: AccountMembershipService;
  /** J/2 token-native own browser-session list and sign-out. Mounted
   *  unconditionally (PAT only, denied while the kill switch is off). */
  accountSessionService?: AccountSessionService;
  /** G/1 token-native invitation create and cancel
   *  (docs/design/api-token-invitations-membership.md). Mounted
   *  unconditionally (PAT only, denied while the kill switch is off). */
  organizationInvitationService?: OrganizationInvitationService;
  /** Optional J/4 action-proof composition (`composeApiTokenActionProof`).
   *  index.ts supplies it only while FILESTOR_API_TOKENS_ENABLED is on: without
   *  it every proof-required route keeps the bare ACTION_REAUTH_REQUIRED
   *  refusal and no status route exists. */
  apiTokenActionProof?: ApiTokenActionProofHttp;
  /** Captured at composition. Omitted means the PAT kill switch is off. */
  apiTokenPolicy?: ApiTokenAccessPolicyService;
  corsOrigin: boolean | string[];
  corsCredentials: boolean;
  auditService: AuditService;
  rootService: RootService;
  aclService: AclService;
  fsService: FileSystemService;
  filesService: FilesService;
  r2StorageService: R2StorageService;
  searchIndexer: SearchIndexer;
  searchService: SearchService;
  agentContext: AgentContextService;
  teamContext: TeamContextService;
  contextDelivery: ContextDeliveryService;
  notesIndexService: NotesIndexService;
  agentService: AgentService;
  agentTunnelService: AgentTunnelService;
  adminUserCountsService: AdminUserCountsService;
  supportService: SupportService;
  adminUserListService: AdminUserListService;
  agentReleaseService: AgentReleaseService;
  groupService: GroupService;
  boardService: BoardService;
  issueCatalog: IssueCatalogService;
  ticketWrites: TicketWriteService;
  ticketSuggestions: TicketSuggestionService;
  ticketBacklinks: TicketBacklinkService;
  boardTicketReads: BoardTicketReadService;
  boardTicketWrites: BoardTicketWriteService;
  ticketList: TicketListService;
  ticketLayout: TicketLayoutService;
  ticketDiscussion: TicketDiscussionService;
  ticketReads: TicketReadService;
  boardIssueService: BoardIssueService;
  boardIssueWriteService: BoardIssueWriteService;
  boardCommentService: BoardCommentService;
  boardWorkService: BoardWorkService;
  boardLayoutService: BoardLayoutService;
  boardNoteCopyService: BoardNoteCopyService;
  boardAssetUploadService: BoardAssetUploadService;
  boardGitHubConnectService: BoardGitHubConnectService;
  boardGitHubAccountService: BoardGitHubAccountService;
  boardGitHubImportService: BoardGitHubImportService;
  boardPullRequestService: BoardPullRequestService;
  /** G3a: the signed GitHub delivery inbox. */
  boardGitHubWebhookService: BoardGitHubWebhookService;
  sharesService: SharesService;
  publishService: PublishService;
  /** Shared per-request billing gate — bound to stripe.service's
   *  `requiresSubscription` at the composition root. */
  authDeps: AuthPluginDeps;
  /** File-write billing gate — bound to `isOrgWriteBlockedByBilling`. */
  billingWriteGate: BillingWriteGate;
  orgs: OrganizationRepositoryPort;
  orgTx: OrgUnitOfWork;
  billing: BillingRepository;
  ownershipTransfer: OwnershipTransferService;
}

export function createApp(deps: AppDeps) {
  const {
    auth,
    corsOrigin,
    corsCredentials,
    auditService,
    rootService,
    aclService,
    fsService,
    filesService,
    r2StorageService,
    searchIndexer,
    searchService,
    notesIndexService,
    agentService,
    agentTunnelService,
    agentReleaseService,
    groupService,
    boardService,
    issueCatalog,
    ticketWrites,
    ticketSuggestions,
    ticketBacklinks,
    boardTicketReads,
    boardTicketWrites,
    ticketList,
    ticketLayout,
    ticketDiscussion,
    ticketReads,
    boardIssueService,
    boardIssueWriteService,
    boardCommentService,
    boardWorkService,
    boardLayoutService,
    boardNoteCopyService,
    boardAssetUploadService,
    boardGitHubConnectService,
    boardGitHubAccountService,
    boardGitHubImportService,
    boardPullRequestService,
    boardGitHubWebhookService,
    sharesService,
    publishService,
    authDeps: suppliedAuthDeps,
    billingWriteGate,
  } = deps;
  const apiTokenPolicy = deps.apiTokenPolicy ?? new ApiTokenAccessPolicyService();
  const authDeps = { ...suppliedAuthDeps, apiTokenPolicy };
  let tokenRoutes: ReadonlyMap<string, ApiTokenRoutePolicy> = new Map();

  const handoffRegistrations = protectBillingHandoffRegistrations(new Elysia(), apiTokenPolicy.enabled);

  // Each route group mounts its own auth plugin; the plugin's
  // `authenticate` derive is scoped to that group (auth-macro.ts), so mount
  // order can't leak one group's `authenticate` into another. (It used to
  // be global — an auth-only group stripped ctx.audit from every later
  // group, #181.) Pinned by tests/app.test.ts + auth-plugin-scope.test.ts,
  // and the layer checker requires every route file that uses
  // `authenticate` to mount the plugin itself.
  const app = mountAuthPipeline(
    handoffRegistrations.app
      // Must stay first — see the header comment.
      .use(createDomainErrorPlugin())
      .onRequest(({ set, request, server }) => {
        applySecurityHeaders(set.headers);
        // The TCP peer is the root of the client address every per-IP rate
        // limit and audit row uses (docs/design/security-client-address.md).
        recordSocketPeer(request, server?.requestIP(request)?.address);
        // Better Auth reads X-Forwarded-For itself (its limiter and
        // session.ip_address): hand it the resolved address only.
        normalizeForwardedFor(request);
      })
      .use(createApiTokenBoundary(apiTokenPolicy, sessionAuthCookieNames(auth), () => tokenRoutes, deps.apiTokenActionProof, deps.contextDelivery))
      .use(cors({
        origin: corsOrigin,
        credentials: corsCredentials,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
        exposeHeaders: [...CORS_EXPOSED_HEADERS],
        // X-Signup-Token carries the one-time token from
        // /api/signup/verify-code → consumed by the signup gate before
        // /api/auth/sign-up/email. The browser sends a preflight for any
        // non-CORS-safelisted header.
        allowedHeaders: ["Content-Type", "Authorization", "X-Signup-Token",
          ...(apiTokenPolicy.enabled ? ["Filestor-Context-Revision"] : []),
          ...(deps.apiTokenManagement ? ["X-Filestor-Token-Reauth", "X-Filestor-Google-Account"] : []),
          // J/4.2 redemption selector, only with the optional composition.
          ...(deps.apiTokenActionProof ? ["X-Filestor-Action-Proof"] : [])],
      }))
      .get("/api/health", () => ({ status: "ok" }), apiTokenUnavailable)
      .get("/api/auth/config", () => ({
        authEnabled: isAuthEnabled(),
        googleAuthEnabled: isGoogleAuthEnabled(),
        maxUploadBytes: getMaxUploadBytes(),
      }) satisfies AuthConfig, apiTokenUnavailable)
      // Public routes (no auth required)
      .use(createSetupRoutes(deps.signupDeps, new SetupInitializationService(deps.signupDeps), (request, resume) => new BetterAuthSetupSession(auth, request, resume)))
      .use(createInvitationRoutes(deps.signupDeps, createBetterAuthInvitationAccounts(auth)))
      .use(createOrganizationRoutes(auth, auditService, {
        plans: new OrganizationPlanService(deps.orgs, deps.orgTx, isStripeEnabled),
        ownershipTransfer: deps.ownershipTransfer,
        authDeps,
      }))
      .use(createPrincipalRoutes(auth, deps.principalReadService, apiTokenPolicy))
      .use(createOrganizationReadRoutes(auth, deps.organizationReadService, apiTokenPolicy))
      .use(createAccountReadRoutes(auth, deps.accountReadService, apiTokenPolicy))
      .use(createApiTokenSelfRoutes(auth, deps.apiTokenSelfService, apiTokenPolicy))
      .use(createAccountOrganizationRoutes(auth, deps.accountOrganizationService, apiTokenPolicy, deps.accountMembershipService))
      .use(createAccountSessionRoutes(auth, deps.accountSessionService, apiTokenPolicy))
      .use(createOrganizationMutationRoutes(auth, auditService, deps.organizationMutationService, apiTokenPolicy, deps.organizationInvitationService))
      .use(deps.apiTokenActionProof ? createApiTokenActionProofRoutes(auth, deps.apiTokenActionProof, apiTokenPolicy) : new Elysia())
      .use(createSignupVerificationRoutes(auth, deps.signupDeps))
      // Stripe routes — mix of public (signup-setup-intent, webhook) and
      // protected (subscribe, portal-session, subscription). Mounted before
      // the /api/auth/* catch-all so the signup-token gate doesn't intercept
      // the SetupIntent request.
      .use(createStripeRoutes(auth, auditService, {
        handoffs: new BillingHandoffService({ orgs: deps.orgs }),
        mutations: new BillingMutationService({ orgs: deps.orgs, orgTx: deps.orgTx }),
        signup: deps.signupDeps,
        orgs: deps.orgs,
        orgTx: deps.orgTx,
        billing: deps.billing,
        authDeps,
      }))
      // Public share-link endpoints: token-in-URL authorization, no
      // session. Must mount BEFORE the /api/auth/* catch-all so the auth
      // handler doesn't intercept anonymous downloads.
      .use(createPublicShareRoutes(new PublicShareService(sharesService, r2StorageService)))
      // Public publish-page endpoints: token or pretty-slug authorization, no
      // session. Same placement rationale as the public share routes above.
      .use(createPublicPublishRoutes(publishService)),
    deps,
  )
    // Absent unless the composition supplies it (index.ts: only while
    // FILESTOR_API_TOKENS_ENABLED is on).
    .use(deps.apiTokenManagement ? createApiTokenRoutes(deps.apiTokenManagement) : new Elysia())
    // Protected routes (auth required)
    .use(createRootsRoutes(auth, rootService, auditService, authDeps))
    .use(createFilesRoutes(auth, {
      files: filesService,
      audit: auditService,
      authDeps,
    }))
    .use(createAdminUserCountsRoutes(auth, deps.adminUserCountsService, auditService, authDeps))
    .use(createSupportRoutes({ auth, service: deps.supportService, origins: corsOrigin }))
    .use(createAdminUserListRoutes(auth, deps.adminUserListService, auditService, authDeps))
    .use(createAuditRoutes(auth, auditService, authDeps))
    .use(createSharesRoutes(auth, sharesService, fsService, auditService, authDeps, billingWriteGate))
    .use(createPublishRoutes(auth, publishService, fsService, auditService, authDeps, billingWriteGate))
    .use(createSearchRoutes(auth, searchService, searchIndexer, auditService, authDeps))
    .use(createTeamContextRoutes(auth, deps.teamContext, auditService, authDeps))
    .use(createAgentContextRoutes(auth, deps.agentContext, auditService, authDeps))
    .use(createNotesRoutes(auth, notesIndexService, auditService, authDeps))
    .use(createAgentsRoutes(auth, agentService, agentTunnelService, agentReleaseService, auditService, authDeps))
    .use(createAgentReleasesRoutes(auth, agentReleaseService, agentService, auditService, authDeps))
    .use(createGroupsRoutes(auth, groupService, auditService, authDeps))
    .use(createBoardDirectoryRoutes(auth, boardService, auditService, authDeps))
    .use(new Elysia()
      .use(createIssueDatabaseRoutes(auth, issueCatalog, auditService, authDeps))
      .use(createTicketReadRoutes(auth, ticketReads, auditService, authDeps))
      .use(createTicketWriteRoutes(auth, ticketWrites, auditService, authDeps))
      .use(createTicketSuggestionRoutes(auth, ticketSuggestions, auditService, authDeps))
      .use(createTicketBacklinkRoutes(auth, ticketBacklinks, auditService, authDeps))
      .use(createTicketListRoutes(auth, ticketList, auditService, authDeps))
      .use(createTicketLayoutRoutes(auth, ticketLayout, auditService, authDeps))
      .use(createTicketDiscussionRoutes(auth, ticketDiscussion, auditService, authDeps)))
    .use(new Elysia()
      .use(createBoardTicketReadRoutes(auth, boardTicketReads, auditService, authDeps))
      .use(createBoardTicketWriteRoutes(auth, boardTicketWrites, auditService, authDeps)))
    .use(createBoardIssueRoutes(auth, boardIssueService, auditService, authDeps))
    .use(createBoardIssueWriteRoutes(auth, boardIssueWriteService, auditService, authDeps))
    .use(createBoardCommentRoutes(auth, boardCommentService, auditService, authDeps))
    .use(createBoardWorkRoutes(auth, boardWorkService, auditService, authDeps))
    .use(createBoardLayoutRoutes(auth, boardLayoutService, auditService, authDeps))
    .use(createBoardNoteCopyRoutes(auth, boardNoteCopyService, auditService, authDeps))
    .use(createBoardAssetRoutes(auth, boardAssetUploadService, auditService, authDeps))
    .use(createBoardGitHubRoutes(auth, { connect: boardGitHubConnectService, accounts: boardGitHubAccountService, audit: auditService, authDeps, callbackRelayOrigin: deps.callbackRelayOrigin }))
    .use(createBoardGitHubImportRoutes(auth, boardGitHubImportService, auditService, authDeps))
    .use(createBoardPullRequestRoutes(auth, boardPullRequestService, auditService, authDeps))
    .use(createGitHubWebhookRoutes(boardGitHubWebhookService))
    // Agent WebSocket — authenticated by a short-lived ticket minted from
    // X-Agent-Id / X-Agent-Secret headers, not a session cookie.
    .use(createAgentWebSocketRoutes(agentService));
  tokenRoutes = handoffRegistrations.attest(collectApiTokenRoutePolicies(app.routes));
  return app;
}
