import { TeamContextService } from "./services/team-context.service";
import { ContextDeliveryService } from "./services/context-delivery.service";
import { R2ContextStore } from "./services/context-storage";
import { ContextSnapshotSchema, SqliteContextFiles } from "./db/repositories/context-snapshot.repository";
import { AgentContextService } from "./services/agent-context.service";
import { DrizzleAgentContextRepository } from "./db/repositories/agent-context.repository";
import { BoardNoteCopyService } from "./services/board-note-copy.service";
import { FilesBoardNoteSource } from "./services/board-note-source.service";
import { InvitationIdVisibilityService } from "./services/invitation-id-visibility";
import { AuthEventAuditService } from "./services/audit.service";
import { OrganizationBillingEvidenceService } from "./services/organization-billing-evidence.service";
import { DrizzleOrganizationBillingFactsRepository } from "./db/repositories/organization-billing-facts.repository";
import { SessionOrganizationDeletionService } from "./services/session-organization-deletion.service";
import { DrizzleSessionOrganizationDeletionUnitOfWork } from "./db/repositories/session-organization-deletion.repository";
import { PrincipalReadService } from './services/principal-read.service';
import { OrganizationReadService } from './services/organization-read.service';
import { AccountReadService } from './services/account-read.service';
import { DrizzleAccountReadRepository } from "./db/repositories/account-read.repository";
import { DrizzleApiTokenRepository, DrizzleApiTokenSelfUnitOfWork } from "./db/repositories/api-token.repository";
import { DrizzleSecurityAuditRepository } from "./db/repositories/security-audit.repository";
import { DrizzleCustomDomainCheckBudgetRepository } from "./db/repositories/custom-domain-check-budget.repository";
import { ApiTokenListCursorCodec, ApiTokenManagementCrypto } from "./security/api-token-management-crypto";
import { DrizzleAccountOrganizationRepository, DrizzleAccountOrganizationUnitOfWork } from "./db/repositories/account-organization.repository";
import { DrizzleApiTokenRateBudgetRepository } from "./db/repositories/api-token-rate-budget.repository";
import { AccountOrganizationService } from "./services/account-organization.service";
import { AccountMembershipService } from "./services/account-membership.service";
import { OrganizationMutationService } from "./services/organization-mutation.service";
import {
  DrizzleOrganizationDeletionPrecheckRepository, DrizzleOrganizationDeletionUnitOfWork, DrizzleOrganizationSettingsUnitOfWork,
} from "./db/repositories/organization-mutation.repository";
import type { OrganizationBillingEvidenceReader } from "./db/repositories/organization-billing-evidence.repository";
import { DrizzleAccountMembershipLeaveUnitOfWork } from "./db/repositories/account-membership-leave.repository";
import { OrganizationInvitationService } from "./services/organization-invitation.service";
import {
  DrizzleOrganizationInvitationCancelUnitOfWork, DrizzleOrganizationInvitationCreateUnitOfWork, DrizzleOrganizationInvitationPrecheckRepository,
  DrizzleOrganizationInvitationReadRepository,
} from "./db/repositories/organization-invitation.repository";
import { ApiTokenRateBudgetService } from "./services/api-token-rate-budget.service";
import { ApiTokenSelfService } from "./services/api-token-self.service";
import { AccountSessionService } from "./services/account-session.service";
import { DrizzleAccountSessionRepository, DrizzleAccountSessionUnitOfWork } from "./db/repositories/account-session.repository";
import { SecurityAuditService } from "./services/security-audit.service";
import { apiTokenProductionConfigFromEnv, apiTokensEnabledFromEnv, composeApiTokenProduction } from "./api-token-production";
import { closeDatabase, createDedicatedClient, getDb, getReleaseDb, initDatabase } from "./db/database";
import { DrizzleAclRepository } from "./db/repositories/acl.repository";
import { DrizzleAgentRepository } from "./db/repositories/agent.repository";
import { DrizzleAdminUserCountsRepository } from "./db/repositories/admin-user-counts.repository";
import { DrizzleAdminUserListRepository } from "./db/repositories/admin-user-list.repository";
import { DrizzleAgentReleaseRepository, createAgentReleaseUnitOfWork } from "./db/repositories/agent-release.repository";
import { DrizzleAppSettingsRepository, createRetentionSettingUnitOfWork } from "./db/repositories/app-settings.repository";
import type { PlatformOperationAuditPort } from "./services/security-audit-ports";
import { DrizzleAuditRepository } from "./db/repositories/audit.repository";
import { DrizzleAuthReadRepository } from "./db/repositories/auth-read.repository";
import { DrizzleBillingRepository } from "./db/repositories/billing.repository";
import { DrizzleGroupRepository } from "./db/repositories/group.repository";
import { DrizzleOrganizationRepository } from "./db/repositories/organization.repository";
import { DrizzlePublishProfileRepository, createPublishProfileUnitOfWork } from "./db/repositories/publish-profile.repository";
import { DrizzleRootRepository } from "./db/repositories/root.repository";
import { DrizzleSearchIndexRepository } from "./db/repositories/search-index.repository";
import { DrizzleShareRepository } from "./db/repositories/share.repository";
import {
  CUSTOM_HOSTNAME_SWEEP_LOCK,
  DrizzleCustomHostnameReleaseUnitOfWork,
  DrizzleCustomHostnameSweepRepository,
  PgSessionAdvisoryLock,
} from "./db/repositories/custom-hostname.repository";
import { databaseUrlFromEnv } from "./db/connection-config";
import { assertProductionPublicOrigins } from "./utils/public-origin-config";
import { assertAuthCookieConfig } from "./utils/auth-cookie-config";
import { assertLeastPrivilegeDatabaseRole } from "./db/role-privileges";
import { DrizzleUnitOfWork } from "./db/unit-of-work";
import { makeSignupDeps } from "./db/signup-deps";
import { prepareSetupTokenAtBoot } from "./services/setup.service";
import { encryptLegacyPlaintextSecrets } from "./db/secret-migration";
import { appBaseUrl, authBaseUrl, getAllowedOrigins, isAuthEnabled, isGoogleAuthEnabled } from "./auth";
import { agentWebSocketOptions } from "./middleware/agent-websocket";
import { callbackRelayOrigin } from "./middleware/oauth-callback-relay";
import { parseGitHubAppConfig } from "./services/github-app-config";
import { GitHubAppClient } from "./services/github-app-client";
import { DrizzleGitHubAccountRepository, DrizzleGitHubConnectFlowRepository } from "./db/repositories/board-github.repository";
import { DrizzleGitHubBindingRepository } from "./db/repositories/board-github-binding.repository";
import { BoardGitHubImportService } from "./services/board-github-import.service";
import { BoardGitHubInstallationConsumer } from "./services/board-github-installation.consumer";
import { BoardGitHubDeliverySweepConsumer } from "./services/board-github-delivery-sweep";
import { BoardGitHubPrRefreshConsumer } from "./services/board-github-pr-refresh.consumer";
import { BoardGitHubPrReconcileConsumer } from "./services/board-github-pr-reconcile.consumer";
import { BoardGitHubReconcileConsumer } from "./services/board-github-reconcile";
import { BoardGitHubAccessCheckConsumer } from "./services/board-github-access-check.consumer";
import { BoardGitHubWebhookService } from "./services/board-github-webhook.service";
import { DrizzleGitHubDeliveryRepository } from "./db/repositories/board-github-delivery.repository";
import { BoardPullRequestService } from "./services/board-pull-request.service";
import { BoardGitHubUnlinkConsumer } from "./services/board-github-unlink.consumer";
import { BoardDeleteConsumer } from "./services/board-delete.consumer";
import { DrizzleBoardDeletionRepository } from "./db/repositories/board-deletion.repository";
import { BoardGitHubConnectService } from "./services/board-github-connect.service";
import { BoardGitHubAccountService } from "./services/board-github-account.service";
import { githubConnectUrls } from "./services/board-github-urls";
import { createBetterAuthInvitationMailer } from "./auth/organization-invitation-mailer";
import { createApp } from "./app";
import { RootService } from "./services/root.service";
import { FileSystemService } from "./services/filesystem.service";
import { FilesService } from "./services/files.service";
import { OwnershipTransferService } from "./services/ownership-transfer.service";
import { DrizzleOwnershipTransferUnitOfWork } from "./db/repositories/ownership-transfer.repository";
import { R2StorageService } from "./services/r2-storage.service";
import { PublicHttpsEgress } from "./security/public-egress";
import { backfillBucketVersioning } from "./services/versioning-backfill.service";
import { handleInvitationGoogleCallback, isInvitationGoogleCallbackRequest } from "./routes/invitation.routes";
import { invitationPlan } from "./services/organization-plan.service";
import { SubscriptionSeatService } from "./services/subscription-seat.service";
import { DrizzleSubscriptionSeatRepository } from "./db/repositories/subscription-seat.repository";
import { isOrgWriteBlockedByBilling, requiresSubscription, isStripeEnabled } from "./services/stripe.service";
import {
  handleSignupGoogleCallback,
  isSignupGoogleCallbackRequest,
} from "./routes/signup-verification.routes";
import { SearchIndexer } from "./services/search-indexer.service";
import { SearchService } from "./services/search.service";
import { NotesIndexService } from "./services/notes-index.service";
import { backgroundTasks } from "./services/background-tasks";
import { httpShutdownFor, runShutdownSequence } from "./services/shutdown-sequence";
import { DrizzleBoardJobRepository } from "./db/repositories/board-job.repository";
import { BoardJobAdmission } from "./services/board-job-admission.service";
import { BoardJobHost } from "./services/board-job-host";
import { BoardJobRuntime, type BoardJobConsumer } from "./services/board-job-runtime.service";
import { hostname, tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { R2BoardStore } from "./services/r2-board-store";
import { R2IssueStore } from "./services/r2-issue-store";
import { openBoardDatabase, schemaDigest } from "./services/board-database-schema";
import { IssueSnapshotSchema } from "./db/repositories/issue-snapshot.repository";
import { DrizzleIssuePublishGuard } from "./db/repositories/issue-publish.repository";
import { DrizzleIssueDeletionRepository } from "./db/repositories/issue-deletion.repository";
import { IssueDeleteConsumer } from "./services/issue-delete.consumer";
import { IssueAuditService } from "./services/issue-audit.service";
import { IssueAuditSweepConsumer } from "./services/issue-audit-sweep.consumer";
import { SqliteIssueAudit } from "./db/repositories/issue-sqlite/audit.repository";
import { DrizzleIssueAuditDelivery } from "./db/repositories/issue-audit-delivery.repository";
import { DrizzleBoardLocator } from "./db/repositories/board-locator.repository";
import { DrizzleBoardFacts } from "./db/repositories/board-facts.repository";
import { BoardStorageRoute } from "./db/repositories/board-storage-route";
import { StorageRoutedBoardReads } from "./db/repositories/board-routed-reads.repository";
import { StorageRoutedGitHubReads } from "./db/repositories/board-routed-github-reads.repository";
import { bucketBoardTransaction } from "./db/repositories/board-sqlite/board-transaction";
import { bucketGitHubTransaction } from "./db/repositories/board-sqlite/github-transaction";
import { StorageRoutedJobFileReads } from "./db/repositories/board-job-file-reads.repository";
import { DrizzleBoardPullRequestRouting } from "./db/repositories/board-pull-request-routing.repository";
import { BoardCrossBoardPullRequests } from "./services/board-cross-board-pulls.service";
import { BoardJobPages } from "./services/board-job-pages";
import type { BoardLocation } from "./services/board-store-ports";
import type { GitHubControlTransaction, GitHubImportTransaction } from "./services/board-github-ports";
import type { BoardCatalogTransaction } from "./services/board-ports";
import { SqliteBoardOutbox } from "./db/repositories/board-sqlite/outbox.repository";
import { DrizzleBoardOutboxDrainRepository } from "./db/repositories/board-outbox-drain.repository";
import { BoardOutboxDrainService } from "./services/board-outbox-drain.service";
import { BoardOutboxSweepConsumer } from "./services/board-outbox-sweep.consumer";
import { BoardOutboxSigner, BOARD_RECORD_SIGNING_PURPOSE } from "./services/board-outbox-signer";
import { BoardFilePersistence } from "./services/board-persistence";
import { deriveDataSubkeys } from "./security/secret-crypto";
import { BucketBoardAssetStore } from "./services/bucket-board-asset-store";
import { StorageRoutedAssetReads } from "./db/repositories/board-routed-asset-reads.repository";
import { AgentService } from "./services/agent.service";
import { RegistryAgentConnection } from "./services/agent-connection.service";
import { AgentStorageService } from "./services/agent-storage.service";
import { AgentTunnelService } from "./services/agent-tunnel.service";
import { AdminUserCountsService } from "./services/admin-user-counts.service";
import { SupportService } from "./services/support.service";
import { supportConfirmation } from "./services/support-mail";
import { DrizzleSupportRepository } from "./db/repositories/support.repository";
import { sendEmail } from "./services/email-dispatcher.service";
import { AdminUserListService } from "./services/admin-user-list.service";
import { AgentReleaseService } from "./services/agent-release.service";
import { GroupService } from "./services/group.service";
import { BoardAccessService } from "./services/board-access.service";
import { BoardService } from "./services/board.service";
import { IssueCatalogService } from "./services/issue-catalog.service";
import { TicketFileService } from "./services/ticket-file.service";
import { TicketReadService } from "./services/ticket-read.service";
import { TicketWriteService } from "./services/ticket-write.service";
import { TicketSuggestionService } from "./services/ticket-suggestion.service";
import { TicketBacklinkService } from "./services/ticket-backlink.service";
import { BoardTicketReadService } from "./services/board-ticket-read.service";
import { TicketTargetService } from "./services/ticket-target.service";
import { StorageRoutedTicketLinks } from "./db/repositories/board-ticket-reads.repository";
import { BoardTicketWriteService } from "./services/board-ticket-write.service";
import { TicketListService } from "./services/ticket-list.service";
import { TicketLayoutService } from "./services/ticket-layout.service";
import { TicketDiscussionService } from "./services/ticket-discussion.service";
import { SqliteTicketIdentities } from "./db/repositories/issue-sqlite/identity.repository";
import { SqliteTickets } from "./db/repositories/issue-sqlite/ticket.repository";
import { SqliteTicketSuggestions } from "./db/repositories/issue-sqlite/suggestions.repository";
import { SqliteTicketLayout } from "./db/repositories/issue-sqlite/layout.repository";
import { SqliteTicketDiscussion } from "./db/repositories/issue-sqlite/discussion.repository";
import { SqliteIssueReceipts } from "./db/repositories/issue-sqlite/receipt.repository";
import { DrizzleIssueCatalogRepository } from "./db/repositories/issue-catalog.repository";
import { DrizzleIssuePrefixRepository } from "./db/repositories/issue-prefix.repository";
import { BoardIssueService } from "./services/board-issue.service";
import { BoardIssueWriteService } from "./services/board-issue-write.service";
import { DrizzleBoardAssetRepository } from "./db/repositories/board-asset.repository";
import { BoardAssetLifecycleService } from "./services/board-asset-lifecycle.service";
import { BoardAssetCleanupConsumer } from "./services/board-asset-cleanup.consumer";
import { BoardAssetUploadService } from "./services/board-asset-upload.service";
import { SharpBoardImageProcessor } from "./services/sharp-board-image-processor";
import { BoardCommentService } from "./services/board-comment.service";
import { BoardWorkService } from "./services/board-work.service";
import { BoardLayoutService } from "./services/board-layout.service";
import { DrizzleBoardReadRepository } from "./db/repositories/board-read.repository";
import { DrizzleBoardRepository } from "./db/repositories/board.repository";
import { DrizzleBoardReceiptRepository } from "./db/repositories/board-receipt.repository";
import { AclService } from "./services/acl.service";
import { OfficeConversionService } from "./services/office-conversion.service";
import { SharesService } from "./services/shares.service";
import { PublishService } from "./services/publish.service";
import { createCloudflareCustomHostnameServiceFromEnv } from "./services/cloudflare-custom-hostname.service";
import { CustomHostnameReleaseService } from "./services/custom-hostname-release.service";
import {
  CustomHostnameReconciler,
  customHostnameSweepModeFromEnv,
  scheduleCustomHostnameSweep,
} from "./services/custom-hostname-reconciler.service";
import { CUSTOM_DOMAIN_DEADLINES } from "./utils/custom-hostname-lifecycle";
import { AuditService } from "./services/audit.service";
import { setHelloHandler } from "./services/agent-registry.service";
import { assertSafeAuthBypassConfiguration, assertTrustedProxyConfiguration, getMaxRequestBodyBytes } from "./security";

// All backend config lives in backend/.env (auto-loaded by Bun from the
// backend cwd; injected by compose via env_file). The DB connection is built
// from the discrete POSTGRES_* vars — there is no DATABASE_URL knob.
// databaseUrlFromEnv() throws with an actionable message if any are missing.
const connectionString = databaseUrlFromEnv();
const PORT = Number(process.env.PORT ?? 40000);

// Ensure BETTER_AUTH_SECRET is set in all environments.
// Without it, better-auth falls back to a hardcoded default that is publicly known.
assertSafeAuthBypassConfiguration();
// Client-address trust (docs/design/security-client-address.md): production
// refuses to boot until TRUSTED_PROXIES states the proxy topology, and a
// malformed entry refuses everywhere.
assertTrustedProxyConfiguration();

// FIX-75: in production APP_URL, BETTER_AUTH_URL and every APP_TRUSTED_ORIGINS
// entry must be a public https origin; emailed bearer links and the trusted
// origins come from them (docs/design/fix-75-production-public-urls.md).
assertProductionPublicOrigins();

// FIX-77: auth cookies are host-only, and production refuses COOKIE_DOMAIN
// (docs/design/fix-77-host-only-auth-cookies.md). With a separate auth host,
// the Google and GitHub callbacks are relayed to APP_URL (FIX-85).
assertAuthCookieConfig(process.env);

// The API-token operator kill switch (docs/design/api-token-production-composition.md),
// read once here. When it is on, its configuration is validated now, before
// any database work or boot task, so a bad APP_URL or BETTER_AUTH_URL
// refuses to boot. Off, nothing token-related is read.
const apiTokensEnabled = apiTokensEnabledFromEnv();
const apiTokenConfig = apiTokensEnabled ? apiTokenProductionConfigFromEnv() : null;

if (!process.env.BETTER_AUTH_SECRET) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("BETTER_AUTH_SECRET must be set in production");
  }
  process.env.BETTER_AUTH_SECRET = crypto.randomUUID() + crypto.randomUUID();
  console.warn("WARNING: BETTER_AUTH_SECRET not set — generated a random ephemeral secret (sessions will not survive restarts)");
}

// FILESTOR_DATA_KEY is the master key for envelope encryption of customer-
// supplied secrets (R2/S3 keys, tunnel signing keys) at rest in Postgres.
// Without it those rows can't be decrypted across restarts.
if (!process.env.FILESTOR_DATA_KEY && process.env.NODE_ENV === "production") {
  throw new Error("FILESTOR_DATA_KEY must be set in production (base64url-encoded 32 bytes)");
}

// The role must be least-privilege before anything (migrations included)
// runs as it; production refuses a superuser or other elevated role
// (docs/design/security-postgres-app-role.md).
await assertLeastPrivilegeDatabaseRole(connectionString);

// Initialize database
await initDatabase(connectionString);
// Idempotent at-rest encryption sweep for any legacy plaintext customer
// secrets in the DB. No-op once every row is in v1: format.
await encryptLegacyPlaintextSecrets();
const corsOrigins = getAllowedOrigins();
const corsOriginSetting = corsOrigins.includes("*") ? true : corsOrigins;
const corsCredentials = !corsOrigins.includes("*");

// Initialize services
// Composition root: repositories are bound to the pooled executor here;
// bucketStorage and readableScopes are thunks because R2StorageService
// and AclService themselves consume this RootService — the lazy edges
// break the construction cycle.
const rootService: RootService = new RootService({
  rootRepository: new DrizzleRootRepository(getDb()),
  agentLookup: new DrizzleAgentRepository(getDb()),
  bucketStorage: () => r2StorageService,
  readableScopes: () => aclService,
});
// One shared AgentRepository + AgentConnection — the repository is the
// sole writer of `agent` columns (M3) and the connection the sole RPC/
// lifecycle edge into the live-socket registry (M4).
const agentRepository = new DrizzleAgentRepository(getDb());
const agentConnection = new RegistryAgentConnection();
const agentTunnelService = new AgentTunnelService(agentRepository);
// Explicit type: the bucketStorage thunk above closes over this binding,
// which otherwise makes inference circular (rootService ↔ r2StorageService).
// Every connection to a tenant-supplied object-storage endpoint (SDK and
// CORS probe) is dialed only to an address proven public at dial time —
// docs/design/security-object-storage-egress.md.
const objectStorageEgress = new PublicHttpsEgress();
const r2StorageService: R2StorageService = new R2StorageService(rootService, objectStorageEgress);
const agentStorageService = new AgentStorageService(rootService, agentConnection);
// One shared adapter instance each — previously fsService built a second
// R2StorageService internally, duplicating the S3 client cache.
const fsService = new FileSystemService(rootService, agentTunnelService, r2StorageService, agentStorageService);
// Search lives in Postgres after migration 0016. The remaining on-disk
// consumer is the office-conversion preview cache, which uses FILESTOR_DATA_DIR.
const filestorDataDir = process.env.FILESTOR_DATA_DIR
  ?? `${process.env.HOME}/.filestor/data`;
const groupService = new GroupService({
  groupRepository: new DrizzleGroupRepository(getDb()),
  rootRepository: new DrizzleRootRepository(getDb()),
});
// Board jobs (docs/design/board-jobs-runtime.md): in-process, strict opt-in.
// The consumer registry is closed; production consumers arrive with their
// features (A1, G2). Without the flag no process heartbeats, so admission
// refuses every job-backed command with 503 BOARD_JOBS_UNAVAILABLE.
// S1k (docs/design/board-storage-sqlite-r2.md section 15.7): a bucket
// board's data lives in one SQLite file in its workspace's R2 root, cached
// locally per ETag. Reads outside a transaction go to each board's own
// storage; catalog reads stay on Postgres.
const boardStore = new R2BoardStore(r2StorageService, process.env.FILESTOR_BOARD_CACHE_DIR ?? joinPath(tmpdir(), "filestor-board-cache"));
const issueStore = new R2IssueStore(r2StorageService, joinPath(tmpdir(), "filestor-issue-cache"),
  new IssueSnapshotSchema(openBoardDatabase, schemaDigest), new DrizzleIssuePublishGuard(getDb()));
const boardLocator = new DrizzleBoardLocator(getDb());
// Board images (docs/design/board-assets.md): a board's images live in its
// own root (S1k-3b; every board since S1l-4a), with their write intents and
// purges in Postgres.
const boardAssetStore = new BucketBoardAssetStore(r2StorageService, boardLocator);
const boardAssetTx = new DrizzleUnitOfWork(getDb(), (tx) => ({ assets: new DrizzleBoardAssetRepository(tx) }));
// The lifecycle runs an operation in its board's unit of work
// (boardPersistence, declared below, is read at call time).
const boardAssetLifecycle = new BoardAssetLifecycleService({ forBoard: (organizationId, boardId) => boardPersistence.forBoard(organizationId, boardId) }, boardAssetTx);
const BOARD_JOB_CONSUMERS: readonly BoardJobConsumer[] = [new BoardAssetCleanupConsumer(boardAssetLifecycle, boardAssetTx, boardAssetStore)];
const boardJobsEnabled = process.env.FILESTOR_BOARD_JOBS_ENABLED === "true";
const boardJobRepository = new DrizzleBoardJobRepository(getDb());
const boardJobAdmission = new BoardJobAdmission(boardJobsEnabled ? boardJobRepository : null);
// Uploads need the jobs runtime that cleans them up; a board's images go to
// its own root.
const boardUploadsEnabled = boardJobsEnabled;
const boardImageProcessor = boardJobsEnabled ? new SharpBoardImageProcessor() : null;
const boardFacts = new DrizzleBoardFacts(getDb());
const boardStorageRoute = new BoardStorageRoute(boardLocator, boardStore);
const boardReads = new StorageRoutedBoardReads({
  route: boardStorageRoute, facts: boardFacts, catalog: new DrizzleBoardReadRepository(getDb()),
});
const boardGitHubReads = new StorageRoutedGitHubReads({ route: boardStorageRoute, facts: boardFacts });
const boardAccess = new BoardAccessService(boardReads, boardUploadsEnabled);
// The catalog's Postgres transaction (S1l-3b): a board's data is in its file.
const boardTx = new DrizzleUnitOfWork(getDb(), (tx): BoardCatalogTransaction => ({
  boards: new DrizzleBoardRepository(tx),
  reads: new DrizzleBoardReadRepository(tx),
  receipts: new DrizzleBoardReceiptRepository(tx),
  audit: new DrizzleAuditRepository(tx),
  jobs: new DrizzleBoardJobRepository(tx),
}));
// stripeDeps is declared further down; defer the lookup to call time. The
// strict verdict treats missing billing state as blocked (fail closed).
// S1k-3a (docs/design/board-storage-sqlite-r2.md section 15.7): a board's
// writes go to its storage. A bucket board's write runs over its file, with
// audit rows, jobs and asset bookkeeping in its signed outbox, drained into
// Postgres before the request continues; the per-workspace sweep drains what
// a failed drain left behind.
const boardRecordSigner = new BoardOutboxSigner(deriveDataSubkeys(BOARD_RECORD_SIGNING_PURPOSE));
const issueRoots = new DrizzleRootRepository(getDb());
const issueDelivery = new DrizzleIssueAuditDelivery(getDb(), issueRoots);
const issueAudit = new IssueAuditService(issueStore, (db, scope) => new SqliteIssueAudit(db, scope, boardRecordSigner),
  issueDelivery, boardJobRepository, (location) => console.error(`Issue database ${location.databaseId} audit delivery deferred`));
const boardOutboxDrain = new BoardOutboxDrainService(boardStore, (db, scope) => new SqliteBoardOutbox(db, scope, boardRecordSigner),
  new DrizzleUnitOfWork(getDb(), (tx) => ({
    drained: new DrizzleBoardOutboxDrainRepository(tx), audit: new DrizzleAuditRepository(tx),
    jobs: new DrizzleBoardJobRepository(tx), assets: new DrizzleBoardAssetRepository(tx),
  })));
const boardOutboxDrained = new DrizzleBoardOutboxDrainRepository(getDb());
const bucketTransactionDeps = {
  facts: boardFacts, signer: boardRecordSigner, catalog: new DrizzleBoardReadRepository(getDb()), boardRow: new DrizzleBoardRepository(getDb()),
  assetBookkeeping: new DrizzleBoardAssetRepository(getDb()),
  appliedEvents: (organizationId: string, boardId: string, eventIds: readonly string[]) => boardOutboxDrained.appliedEvents(organizationId, boardId, eventIds),
};
const boardFileAfterWrite = {
  drain: (location: BoardLocation) => boardOutboxDrain.drain(location),
  jobs: boardJobRepository,
  onDrainError: (location: BoardLocation, error: unknown) => console.error(`board ${location.boardId}: outbox drain failed; the sweep retries it`, error),
};
const boardPersistence = new BoardFilePersistence(boardLocator, boardStore,
  (db, scope) => bucketBoardTransaction(db, scope, bucketTransactionDeps), boardFileAfterWrite);
const boardOutboxSweepConsumer = new BoardOutboxSweepConsumer(boardOutboxDrain, boardLocator);
// S1k-6b: a board created in a root gets its database file there.
const issueTx = new DrizzleUnitOfWork(getDb(), (tx) => ({
  boards: new DrizzleBoardRepository(tx), catalog: new DrizzleIssueCatalogRepository(tx),
  prefixes: new DrizzleIssuePrefixRepository(tx), receipts: new DrizzleBoardReceiptRepository(tx),
  audit: new DrizzleAuditRepository(tx), jobs: new DrizzleBoardJobRepository(tx),
}));
const issueCatalog = new IssueCatalogService(issueTx, issueStore,
  (organizationId) => requiresSubscription(stripeDeps, organizationId), boardJobAdmission);
const ticketFiles = new TicketFileService(issueCatalog, issueDelivery, issueStore, issueAudit, (handle, scope) => ({
  layout: new SqliteTicketLayout(handle),
  suggestions: new SqliteTicketSuggestions(handle),
  identities: new SqliteTicketIdentities(handle), tickets: new SqliteTickets(handle), discussion: new SqliteTicketDiscussion(handle),
  receipts: new SqliteIssueReceipts(handle, scope, boardFacts, boardRecordSigner),
}), boardFacts);
const ticketReads = new TicketReadService(ticketFiles);
const boardLinks = new StorageRoutedTicketLinks(boardStorageRoute);
const ticketTargets = new TicketTargetService(ticketFiles, new DrizzleIssueCatalogRepository(getDb()));
const ticketWrites = new TicketWriteService(ticketFiles, ticketReads);
const ticketSuggestions = new TicketSuggestionService(ticketFiles, ticketWrites);
const ticketBacklinks = new TicketBacklinkService(boardAccess, boardReads, boardLinks, issueCatalog, ticketReads);
const boardTicketReads = new BoardTicketReadService(boardAccess, boardLinks, ticketTargets);
const issueTombstones = new DrizzleIssueDeletionRepository(getDb(), issueRoots);
const boardTicketWrites = new BoardTicketWriteService(boardAccess, boardPersistence, ticketTargets, issueTombstones);
const ticketList = new TicketListService(ticketFiles, ticketBacklinks);
const ticketLayout = new TicketLayoutService(ticketFiles);
const ticketDiscussion = new TicketDiscussionService(ticketFiles);
const boardService = new BoardService(boardReads, boardAccess, boardTx, (organizationId) => requiresSubscription(stripeDeps, organizationId), undefined, {
  create: (location) => boardStore.create(location),
}, boardJobAdmission);
const boardIssueService = new BoardIssueService(boardReads, boardAccess);
const boardIssueWriteService = new BoardIssueWriteService(boardIssueService, boardAccess, boardPersistence);
const boardCommentService = new BoardCommentService(boardReads, boardReads, boardAccess, boardPersistence);
const boardAssetUploadService = new BoardAssetUploadService({
  access: boardAccess, persistence: boardPersistence, lifecycle: boardAssetLifecycle,
  assets: new StorageRoutedAssetReads({ route: boardStorageRoute, bookkeeping: new DrizzleBoardAssetRepository(getDb()) }),
  // Reads of existing images need only storage; uploads also need the jobs
  // runtime (the processor exists only with it), and the access service
  // decides per board's storage whether they are enabled.
  processor: boardImageProcessor, store: boardAssetStore, admission: boardJobAdmission,
});
// Optional GitHub App (docs/design/board-github.md § G1 contract): all five
// GITHUB_APP_* variables or none, validated at boot; a partial or invalid
// set stops the backend. None leaves connecting off.
const githubAppConfig = parseGitHubAppConfig(process.env);
console.log(`github: ${githubAppConfig ? `app ${githubAppConfig.slug} configured` : "no GitHub App configured; connecting off"}`);
const githubApp = githubAppConfig ? new GitHubAppClient(githubAppConfig) : null;
const githubTx = new DrizzleUnitOfWork(getDb(), (tx) => ({
  accounts: new DrizzleGitHubAccountRepository(tx),
  flows: new DrizzleGitHubConnectFlowRepository(tx),
  members: new DrizzleBoardReceiptRepository(tx),
  audit: new DrizzleAuditRepository(tx),
  bindings: new DrizzleGitHubBindingRepository(tx),
}));
const boardGitHubConnectService = new BoardGitHubConnectService({
  github: githubApp, uow: githubTx, flows: new DrizzleGitHubConnectFlowRepository(getDb()), urls: githubConnectUrls(appBaseUrl),
});
const boardGitHubAccountService = new BoardGitHubAccountService({
  github: githubApp, accounts: new DrizzleGitHubAccountRepository(getDb()), uow: githubTx,
});
// G2 imports (§ G2 contract). Starting an import is on since G-UI and P3a
// shipped (2026-11-21); `importAdmission: false` returns it to 503.
// The GitHub control plane's Postgres transaction (S1l-3b).
const githubImportTx = new DrizzleUnitOfWork(getDb(), (tx): GitHubControlTransaction => ({
  boards: new DrizzleBoardRepository(tx),
  reads: new DrizzleBoardReadRepository(tx),
  receipts: new DrizzleBoardReceiptRepository(tx),
  audit: new DrizzleAuditRepository(tx),
  jobs: new DrizzleBoardJobRepository(tx),
  githubAccounts: new DrizzleGitHubAccountRepository(tx),
  bindings: new DrizzleGitHubBindingRepository(tx),
}));
// S1k-4a: the GitHub transaction over a board's file. Its pull requests are
// in the file; bindings and accounts are read from Postgres there, and their
// writes refused.
const githubBoardPersistence = new BoardFilePersistence<GitHubImportTransaction>(boardLocator, boardStore,
  (db, scope) => bucketGitHubTransaction(db, scope, {
    ...bucketTransactionDeps, bindings: new DrizzleGitHubBindingRepository(getDb()), accounts: new DrizzleGitHubAccountRepository(getDb()),
  }), boardFileAfterWrite);
// S1k-5: board-writing jobs commit fenced pages in each board's file.
const boardJobFileReads = new StorageRoutedJobFileReads(boardStorageRoute, boardFacts, boardRecordSigner);
const boardJobPages = new BoardJobPages({ control: githubImportTx, boards: githubBoardPersistence, files: boardJobFileReads });
// S1k-5e: workspace-wide pull request lookups, routed by the binding catalog
// (S1j-3) to each candidate board's file.
const boardCrossBoardPulls = new BoardCrossBoardPullRequests(new DrizzleBoardPullRequestRouting(getDb()),
  (organizationId, boardId, read) => boardJobFileReads.github(organizationId, boardId, ({ pulls }) => read(pulls)));
const boardPullRequestService = new BoardPullRequestService({ access: boardAccess, pulls: boardGitHubReads, persistence: githubBoardPersistence });
// G3a: the signed delivery inbox; without a webhook secret it answers 503.
const boardGitHubWebhookService = new BoardGitHubWebhookService({
  secret: githubAppConfig?.webhookSecret ?? null,
  deliveries: new DrizzleGitHubDeliveryRepository(getDb()),
  uow: new DrizzleUnitOfWork(getDb(), (tx) => ({ deliveries: new DrizzleGitHubDeliveryRepository(tx), jobs: new DrizzleBoardJobRepository(tx) })),
});
const boardGitHubImportService = new BoardGitHubImportService({
  github: githubApp, access: boardAccess, reads: boardReads, accounts: new DrizzleGitHubAccountRepository(getDb()),
  bindings: new DrizzleGitHubBindingRepository(getDb()), uow: githubImportTx, jobs: boardJobAdmission, importAdmission: true, syncAvailable: githubAppConfig?.webhookSecret != null,
});
const boardWorkService = new BoardWorkService(boardReads, boardReads, boardAccess, boardIssueService);
const boardLayoutService = new BoardLayoutService(boardReads, boardAccess, boardPersistence);
const aclService = new AclService(rootService, new DrizzleAclRepository(getDb()));
// One shared SearchIndexRepository — sole accessor for `search_index`
// and `search_index_meta` (BM25 query compilation + index writes).
const searchIndexRepository = new DrizzleSearchIndexRepository(getDb());
const searchIndexer = new SearchIndexer(rootService, r2StorageService, agentConnection, searchIndexRepository);
const searchService = new SearchService(rootService, aclService, searchIndexRepository);
const notesIndexService = new NotesIndexService(rootService, r2StorageService, agentConnection, aclService);
// `agentTx` rebinds the agent + root repos inside one transaction for
// agent delete (the roots referencing the agent go with it).
const agentTx = new DrizzleUnitOfWork(getDb(), (tx) => ({
  agents: new DrizzleAgentRepository(tx),
  roots: new DrizzleRootRepository(tx),
}));
const agentService = new AgentService({
  repo: agentRepository,
  tx: agentTx,
  connection: agentConnection,
  tunnel: agentTunnelService,
});
// AgentService doubles as the update-policy port for the manifest check.
// K/1b: the platform audit sink of a committed token mutation, bound after
// the commit. The security audit service is built below (it reads retention
// through auditService); this adapter resolves it at call time. They are used
// only through the J/4 composition, which is built below only while
// FILESTOR_API_TOKENS_ENABLED is on; while it is off, no request carries a
// reviewed-state verifier.
const platformAudit: PlatformOperationAuditPort = { bindPlatform: (actor, authority) => securityAuditService.bindPlatform(actor, authority) };
const agentReleaseService = new AgentReleaseService(new DrizzleAgentReleaseRepository(getDb()), agentService,
  createAgentReleaseUnitOfWork(getDb()), platformAudit);
// Billing/org slice (9): the org repository is the sole accessor for the
// Better Auth `organization`/`member` aggregate (plan metadata, Stripe
// mirror columns, seat counts); ownership role swaps run in their own ordered
// unit of work (MED-598); the billing
// repository owns the `stripe_webhook_event` claim lease. `orgTx` rebinds
// the org repo inside a transaction for the read-modify-write paths.
const organizationRepository = new DrizzleOrganizationRepository(getDb());
const billingRepository = new DrizzleBillingRepository(getDb());
const orgTx = new DrizzleUnitOfWork(getDb(), (tx) => ({
  orgs: new DrizzleOrganizationRepository(tx),
}));
const stripeDeps = { orgs: organizationRepository };
// The two billing gates are deliberately independent (M-design: plan gate
// reads metadata.plan; the write/subscription gates read the Stripe mirror
// columns) — bind each against the same repo, don't merge them.
const authDeps = {
  requiresSubscription: (organizationId: string) =>
    requiresSubscription(stripeDeps, organizationId),
};
const billingWriteGate = (organizationId: string) =>
  isOrgWriteBlockedByBilling(stripeDeps, organizationId);
const officeConversion = new OfficeConversionService(filestorDataDir, fsService);
const sharesService = new SharesService(rootService, new DrizzleShareRepository(getDb()), billingWriteGate);
const filesService = new FilesService({
  pdfConversion: officeConversion,
  storage: fsService,
  roots: rootService,
  acl: aclService,
  indexer: searchIndexer,
  versions: r2StorageService,
  notesIndex: notesIndexService,
  shares: sharesService,
  billingWrite: billingWriteGate,
});
// Copy into Board reads notes through the member's file access.
const boardNoteCopyService = new BoardNoteCopyService(boardAccess, new FilesBoardNoteSource({
  roots: new DrizzleRootRepository(getDb()), files: filesService, acl: aclService,
}), boardPersistence, boardIssueWriteService);
const auditService = new AuditService(
  new DrizzleAuditRepository(getDb()),
  new DrizzleAppSettingsRepository(getDb()),
  // K/1b: the bound token retention update's transaction and platform sink.
  createRetentionSettingUnitOfWork(getDb()),
  platformAudit,
);
const authAuditDeps = {
  authRead: new DrizzleAuthReadRepository(getDb()),
  invitationIdVisibility: new InvitationIdVisibilityService(organizationRepository),
  authEventAudit: new AuthEventAuditService(organizationRepository, auditService),
};
// Signup-slice repository bundle — setup/invitation/signup-verification
// routes, the sign-up/email token gate, and stripe's intent-completion
// paths all consume it.
const signupDeps = makeSignupDeps();
// First-run setup token (SEC-03): throws on a too-short FILESTOR_SETUP_TOKEN;
// otherwise generates and logs a one-time token while no user exists.
if (isAuthEnabled()) {
  await prepareSetupTokenAtBoot(signupDeps, { publicApiUrl: process.env.BETTER_AUTH_URL });
}
// Account-audience security events (B/4 sink): producers are the J/3
// token-native lifecycle adapter, H/2's token-actor publishing profile
// events and F/3's token organization create. Same retention policy and boot sweep rationale as the org audit log
// (pruned below). This wires no token issuance.
const securityAuditService = new SecurityAuditService(
  new DrizzleSecurityAuditRepository(getDb()), auditService, { now: () => new Date() },
);
const customHostnameService = createCloudflareCustomHostnameServiceFromEnv();
// The guarded delete (docs/design/publishing-custom-hostname-reconciliation.md
// section 5): the only provider deletion, on the dedicated release pool. The
// inline domain-change cleanup runs it as a registered background task, so
// the shutdown drain covers it.
const releasePoolDb = getReleaseDb();
const customHostnameRelease = customHostnameService
  ? new CustomHostnameReleaseService(
      customHostnameService,
      releasePoolDb ? new DrizzleCustomHostnameReleaseUnitOfWork(releasePoolDb) : null,
    )
  : null;
const publishService = new PublishService(
  rootService,
  r2StorageService,
  sharesService,
  new DrizzleShareRepository(getDb()),
  new DrizzlePublishProfileRepository(getDb()),
  organizationRepository,
  aclService,
  undefined,
  customHostnameService,
  securityAuditService,
  // The profile transaction: J/4.6's bound (reviewed) token saves (reached
  // only through the J/4 composition, built only while
  // FILESTOR_API_TOKENS_ENABLED is on) and every
  // custom-domain claim writer (locked save, hostname-locked verified mark,
  // epoch-pinned routing persists).
  createPublishProfileUnitOfWork(getDb()),
  {
    cleanup: customHostnameRelease
      ? {
          scheduleRelease: (hostname, hostnameId) => {
            void backgroundTasks.run("publish.custom-hostname-release", () =>
              customHostnameRelease.release(hostname, hostnameId, "cleanup"));
          },
        }
      : null,
    // H/3 decision 3a: the per-user verify/refresh budget on the primary, for
    // sessions and API tokens alike.
    checkBudget: new DrizzleCustomDomainCheckBudgetRepository(getDb()),
  },
);

// Better Auth, its handler and the API-token surfaces
// (docs/design/api-token-production-composition.md). Auth init sits below the
// repositories because the post-signIn subscription gate reads org/member
// billing rows through the org repo (injected — the Better Auth plugin never
// touches getDb itself). The handler is the centralized middleware factory,
// so the test harness reuses the same rate-limit / audit / security-header
// chain. Built before any boot task starts. With the API-token switch off
// (the default): one plain Better Auth instance, a disabled policy and no
// issuance, approval or action-proof composition, exactly as before. On: D/5 issuance with the
// J/4.3 approval routes and the J/4.2 action-proof gate are live.
const readOrganizationBillingEvidence: OrganizationBillingEvidenceReader = (db, organizationId) =>
  new OrganizationBillingEvidenceService(new DrizzleOrganizationBillingFactsRepository(db)).read(organizationId);

const apiTokens = await composeApiTokenProduction({
  database: getDb(),
  enabled: apiTokensEnabled,
  config: apiTokenConfig,
  subscriptionGate: organizationRepository,
  sessionOrganizationDeletion: new SessionOrganizationDeletionService(new DrizzleSessionOrganizationDeletionUnitOfWork(getDb(), readOrganizationBillingEvidence)),
  auditService,
  authAudit: authAuditDeps,
  securityAudit: securityAuditService,
  passwordResetAudit: securityAuditService,
  billing: authDeps,
  customDomainCnameTarget: customHostnameService?.cnameTarget ?? null,
});
const { auth, handleAuth } = apiTokens;
// The effective Better Auth secret, including development's generated
// fallback: the token budget digests of the F/3 and F/2 services key on it,
// exactly as the issuance and action-proof compositions do.
const betterAuthSecret = (await auth.$context).secret;

// The report-only custom-hostname sweep (section 6.2): a boot run, then every
// 15 minutes with jitter, only when a provider is configured and
// FILESTOR_CUSTOM_HOSTNAME_SWEEP is `report` (the default). It never deletes.
const customHostnameSweepMode = customHostnameSweepModeFromEnv(process.env.FILESTOR_CUSTOM_HOSTNAME_SWEEP);
if (customHostnameSweepMode.warning) console.warn(`WARNING: ${customHostnameSweepMode.warning}`);
const stopCustomHostnameSweep = customHostnameService && customHostnameSweepMode.mode === "report"
  ? scheduleCustomHostnameSweep(new CustomHostnameReconciler({
      mode: customHostnameSweepMode.mode,
      provider: customHostnameService,
      store: new DrizzleCustomHostnameSweepRepository(getDb(), CUSTOM_DOMAIN_DEADLINES.sweepStatementMs),
      singleton: new PgSessionAdvisoryLock(createDedicatedClient, CUSTOM_HOSTNAME_SWEEP_LOCK),
    }), {
      runBoot: (work) => { void backgroundTasks.run("boot.custom-hostname-sweep", work); },
    })
  : null;
// Boot sweep: prune any audit_log rows past the configured retention.
// The sampled-on-insert pruner handles steady-state, but a low-traffic
// deployment that gets one event/day would never trigger it — the boot
// sweep guarantees retention is enforced at least once per process
// lifetime. Failure here is logged but doesn't block startup.
void auditService.scheduleBootPrune();
void backgroundTasks.run("boot.security-audit-prune", () => securityAuditService.pruneExpired(), { retries: 1 });

// Boot sweep: drop expired rendered-PDF previews from FILESTOR_DATA_DIR.
// Same rationale as the audit sweep above — the sampled on-conversion sweep
// handles busy deployments, this one covers the quiet ones. The cache is
// regeneratable, so failure is non-fatal.
void backgroundTasks.run("boot.preview-cache-sweep", async () => {
  const removed = await officeConversion.sweepCache();
  if (removed > 0) console.log("Boot sweep: removed expired preview-cache PDFs", { removed });
}, { retries: 1 });

// Boot backfill: enable bucket versioning on S3 roots that have
// never had it on (Disabled only — Suspended is an admin decision and is
// left alone). Per-root failures are logged and non-fatal; see
// services/versioning-backfill.service.ts for the policy.
void backgroundTasks.run("boot.versioning-backfill", () =>
  backfillBucketVersioning({ roots: rootService, storage: r2StorageService }));

setHelloHandler((agentId, info) => agentService.recordHello(agentId, info));

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error);
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
});

// Build app — the mount chain lives in app.ts (createApp) so tests can
// build the fully-wired app without boot side effects. Order is
// load-bearing: public surface → /api/auth/* pipeline → protected routes.
const contextRepo = new DrizzleAgentContextRepository(getDb());
const personalFiles = new SqliteContextFiles(new R2ContextStore(r2StorageService, joinPath(tmpdir(), "filestor-context-cache"),
  new ContextSnapshotSchema(openBoardDatabase, schemaDigest)));
const teamFiles = new SqliteContextFiles(new R2ContextStore(r2StorageService, joinPath(tmpdir(), "filestor-team-context-cache"),
  new ContextSnapshotSchema(openBoardDatabase, schemaDigest, true)));
const app = createApp({
  principalReadService: new PrincipalReadService(organizationRepository),
  organizationReadService: new OrganizationReadService(organizationRepository, undefined, new DrizzleOrganizationInvitationReadRepository(getDb())),
  accountReadService: new AccountReadService(new DrizzleAccountReadRepository(getDb()), organizationRepository),
  // J/3 PAT-only self/owned-token lifecycle; every route is denied unless
  // FILESTOR_API_TOKENS_ENABLED.
  apiTokenSelfService: new ApiTokenSelfService(
    new DrizzleApiTokenRepository(getDb()), new DrizzleApiTokenSelfUnitOfWork(getDb()), organizationRepository,
    new ApiTokenListCursorCodec(async () => (await auth.$context).secret), securityAuditService,
  ),
  // F/3 PAT-only own-account organization directory, slug check and create.
  // Denied unless FILESTOR_API_TOKENS_ENABLED. The two budget
  // classes use the shared database budget, keyed by HMAC digests under the
  // effective Better Auth secret (development's generated one included).
  accountOrganizationService: (() => {
    const secret = betterAuthSecret;
    return new AccountOrganizationService(
      new DrizzleAccountOrganizationRepository(getDb()), organizationRepository, new DrizzleAccountOrganizationUnitOfWork(getDb()),
      new ApiTokenRateBudgetService(new DrizzleApiTokenRateBudgetRepository(getDb()), new ApiTokenManagementCrypto(secret)),
      securityAuditService,
    );
  })(),
  // F/2a PAT-only bound-organization update and own-membership leave
  // (docs/design/api-token-organization-mutations.md). Not issuance; denied
  // unless FILESTOR_API_TOKENS_ENABLED. Both transactions run on the root
  // executor so the owner row is their first lock (MED-597).
  organizationMutationService: (() => {
    const secret = betterAuthSecret;
    return new OrganizationMutationService(organizationRepository, new DrizzleOrganizationSettingsUnitOfWork(getDb()),
      new ApiTokenRateBudgetService(new DrizzleApiTokenRateBudgetRepository(getDb()), new ApiTokenManagementCrypto(secret)), undefined, {
        // MED-489: precheck is advisory; the deletion transaction repeats
        // the same local billing-history decision under canonical locks.
        precheck: new DrizzleOrganizationDeletionPrecheckRepository(getDb(), readOrganizationBillingEvidence),
        unitOfWork: new DrizzleOrganizationDeletionUnitOfWork(getDb(), readOrganizationBillingEvidence),
        accountAudit: securityAuditService,
      });
  })(),
  accountMembershipService: (() => {
    const secret = betterAuthSecret;
    return new AccountMembershipService(organizationRepository, new DrizzleAccountMembershipLeaveUnitOfWork(getDb()),
      new ApiTokenRateBudgetService(new DrizzleApiTokenRateBudgetRepository(getDb()), new ApiTokenManagementCrypto(secret)),
      securityAuditService);
  })(),
  // J/2 PAT-only own browser-session list and sign-out (MED-484 lock order).
  accountSessionService: new AccountSessionService(
    new DrizzleAccountSessionRepository(getDb()), new DrizzleApiTokenRepository(getDb()), new DrizzleAccountSessionUnitOfWork(getDb()),
    organizationRepository, securityAuditService,
  ),
  // G/1 PAT-only invitation create (proof-required) and cancel
  // (docs/design/api-token-invitations-membership.md). Denied unless
  // FILESTOR_API_TOKENS_ENABLED; both transactions run on the root executor so
  // the owner row is their first lock. The email is Better Auth's own
  // configured sendInvitationEmail hook.
  organizationInvitationService: new OrganizationInvitationService(organizationRepository,
    new DrizzleOrganizationInvitationPrecheckRepository(getDb()), new DrizzleOrganizationInvitationCreateUnitOfWork(getDb()),
    new DrizzleOrganizationInvitationCancelUnitOfWork(getDb()),
    new ApiTokenRateBudgetService(new DrizzleApiTokenRateBudgetRepository(getDb()), new ApiTokenManagementCrypto(betterAuthSecret)),
    createBetterAuthInvitationMailer(auth)),
  apiTokenPolicy: apiTokens.apiTokenPolicy,
  // Both undefined while the switch is off.
  apiTokenManagement: apiTokens.apiTokenManagement,
  apiTokenActionProof: apiTokens.apiTokenActionProof,
  // FIX-85: provider callbacks reach the backend host; relay them to APP_URL,
  // where the host-only cookies are (docs/design/fix-85-callback-relay.md).
  callbackRelayOrigin: callbackRelayOrigin(appBaseUrl(), authBaseUrl()),
  auth,
  signupDeps,
  handleAuth,
  isInvitationGoogleCallbackRequest,
  handleInvitationGoogleCallback: (request) => handleInvitationGoogleCallback(signupDeps, request),
  isSignupGoogleCallbackRequest,
  handleSignupGoogleCallback: (request) => handleSignupGoogleCallback(signupDeps, request),
  getOrgPlan: async (orgId: string) => invitationPlan(await organizationRepository.metadata(orgId)),
  countOrgSeats: (orgId: string) => organizationRepository.countSeats(orgId, new Date()),
  corsOrigin: corsOriginSetting,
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
  agentContext: new AgentContextService(contextRepo, personalFiles, rootService),
  teamContext: new TeamContextService(contextRepo, teamFiles),
  contextDelivery: new ContextDeliveryService(contextRepo, personalFiles, teamFiles),
  agentService,
  agentTunnelService,
  adminUserCountsService: new AdminUserCountsService(new DrizzleAdminUserCountsRepository(getDb()), isAuthEnabled()),
  supportService: new SupportService(
    new DrizzleSupportRepository(getDb()), isAuthEnabled(),
    supportConfirmation(
      process.env.PLAYWRIGHT_E2E_EMAIL_BYPASS === "true" ? async () => {} : sendEmail,
      appBaseUrl(), process.env.SUPPORT_INBOX,
    ),
  ),
  adminUserListService: new AdminUserListService(new DrizzleAdminUserListRepository(getDb()), isAuthEnabled()),
  agentReleaseService,
  groupService,
  boardService,
  issueCatalog,
  ticketReads,
  ticketWrites,
  ticketSuggestions,
  ticketBacklinks,
  boardTicketReads,
  boardTicketWrites,
  ticketList,
  ticketLayout,
  ticketDiscussion,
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
  authDeps,
  billingWriteGate,
  orgs: organizationRepository,
  orgTx,
  billing: billingRepository,
  // MED-598: the role swap runs on the root executor so the actor's owner row
  // is its transaction's first lock.
  ownershipTransfer: new OwnershipTransferService(authAuditDeps.authRead, new DrizzleOwnershipTransferUnitOfWork(getDb())),
});

// Pass Bun.serve options via the listen() object form so the transport
// layer refuses oversized request bodies BEFORE Elysia/Bun materializes
// them into memory. The per-route Content-Length check in
// `maybeRejectOversizedBody` is defense-in-depth for the same property
// (chunked uploads bypass the header check).
app.listen({
  port: PORT,
  maxRequestBodySize: getMaxRequestBodyBytes(),
  websocket: agentWebSocketOptions,
});

if (!process.env.APP_URL) {
  console.warn("WARNING: APP_URL not set — invitation and password-reset links will default to http://localhost:30000");
}

if (isAuthEnabled() && !isGoogleAuthEnabled() && (process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_SECRET)) {
  console.warn("WARNING: Google OAuth is partially configured — set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Google sign-in");
}

// Stripe is gated by isStripeEnabled() (sk + both price IDs) for the signup
// checkout / portal / subscription paths. The webhook endpoint also needs
// STRIPE_WEBHOOK_SECRET to verify Stripe's HMAC signatures — without it,
// EVERY incoming webhook is rejected with 400. We can't refuse to boot
// because plenty of self-hosted installs run without webhooks at all, but
// a partial Stripe config almost always means the operator forgot the
// secret, so warn loudly.
if (
  process.env.STRIPE_SECRET_KEY &&
  process.env.STRIPE_PRICE_INDIVIDUAL &&
  process.env.STRIPE_PRICE_TEAM &&
  !process.env.STRIPE_WEBHOOK_SECRET
) {
  console.warn(
    "WARNING: Stripe is configured but STRIPE_WEBHOOK_SECRET is unset — incoming webhooks will be rejected. " +
    "Set the secret from your Stripe dashboard webhook endpoint (or `stripe listen`) before relying on subscription-state syncing.",
  );
}

// The GitHub consumers that read GitHub, when a GitHub App is configured.
const githubImportConsumers: BoardJobConsumer[] = [
  ...(githubApp
    ? [
    // P2b: pull request refreshes from webhooks.
    new BoardGitHubPrRefreshConsumer({
      github: githubApp, uow: githubImportTx, pages: boardJobPages, pulls: boardCrossBoardPulls, bindings: new DrizzleGitHubBindingRepository(getDb()),
      accounts: new DrizzleGitHubAccountRepository(getDb()), reads: boardReads, billing: billingWriteGate,
    }),
    // P2b-3: pull request reconciliation, re-armed by G3c's chain.
    new BoardGitHubPrReconcileConsumer({
      github: githubApp, pages: boardJobPages, bindings: new DrizzleGitHubBindingRepository(getDb()),
      accounts: new DrizzleGitHubAccountRepository(getDb()), reads: boardReads, billing: billingWriteGate,
    }),
    // G3c: reconciliation, every 15 minutes per pull-request link.
    new BoardGitHubReconcileConsumer({ uow: githubImportTx }),
    // FIX-89: a link paused for access resumes once GitHub answers again.
    new BoardGitHubAccessCheckConsumer({
      github: githubApp, bindings: new DrizzleGitHubBindingRepository(getDb()), accounts: new DrizzleGitHubAccountRepository(getDb()),
      reads: boardReads, billing: billingWriteGate, uow: githubImportTx,
    }),
    // G3a: installation lifecycle deliveries.
    new BoardGitHubInstallationConsumer({
      github: githubApp, deliveries: new DrizzleGitHubDeliveryRepository(getDb()), accounts: new DrizzleGitHubAccountRepository(getDb()),
      uow: new DrizzleUnitOfWork(getDb(), (tx) => ({
        deliveries: new DrizzleGitHubDeliveryRepository(tx), jobs: new DrizzleBoardJobRepository(tx),
        accounts: new DrizzleGitHubAccountRepository(tx), bindings: new DrizzleGitHubBindingRepository(tx),
      })),
    })]
    : []),
  // G3a: delivery retention, independent of new deliveries.
  new BoardGitHubDeliverySweepConsumer({ deliveries: new DrizzleGitHubDeliveryRepository(getDb()) }),
  // G2e: deleting an unlinked binding's pull requests needs no GitHub App.
  new BoardGitHubUnlinkConsumer({ pages: boardJobPages, bindings: new DrizzleGitHubBindingRepository(getDb()) }),
  // Board deletion: purges a deleted board's images and file, then removes its row.
  new IssueDeleteConsumer(new DrizzleIssueDeletionRepository(getDb(), issueRoots), issueStore, issueAudit),
  new IssueAuditSweepConsumer(issueAudit, issueDelivery),
  new BoardDeleteConsumer({ deletion: new DrizzleBoardDeletionRepository(getDb()), locator: boardLocator, store: boardStore }),
];
const boardJobProcessId = `${hostname()}:${process.pid}:${crypto.randomUUID()}`;
const boardJobHost = boardJobsEnabled
  ? new BoardJobHost(
    new BoardJobRuntime(boardJobRepository, [...BOARD_JOB_CONSUMERS, boardOutboxSweepConsumer, ...githubImportConsumers], { processId: boardJobProcessId }),
    boardJobRepository,
    { processId: boardJobProcessId, track: (label, work) => backgroundTasks.run(label, work) },
  )
  : null;
if (boardJobHost) void boardJobHost.start();

let shuttingDown = false;
const seatBilling = new SubscriptionSeatService(new DrizzleSubscriptionSeatRepository(getDb()), organizationRepository);
let seatSyncRunning = false;
const seatTimer = isStripeEnabled() ? setInterval(() => {
  if (seatSyncRunning || shuttingDown) return;
  seatSyncRunning = true;
  void backgroundTasks.run("subscription-seats", async () => {
    for (let i = 0; i < 50 && !shuttingDown; i++) {
      try {
        if (!await seatBilling.runNext()) break;
      } catch {
        // The failed claim becomes available again after its lease.
        console.error("Subscription seat reconciliation failed, will retry");
        break;
      }
    }
  }).finally(() => { seatSyncRunning = false; });
}, 15000) : null;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (seatTimer) clearInterval(seatTimer);
  console.log(`Received ${signal}, shutting down...`);
  // Close provider deletions, stop the sweep, stop listening, wait up to 30 s
  // for in-flight requests and background tasks side by side, force-close the
  // rest and only then close the database: at most 35 s in all
  // (docs/design/backend-shutdown.md; custom-hostname reconciliation R23).
  await runShutdownSequence({
    closeDeletions: () => customHostnameRelease?.closeDeletions(),
    stopSweep: () => stopCustomHostnameSweep?.(),
    stopJobs: () => { boardJobAdmission.close(); boardJobHost?.stop(); },
    abortJobs: () => boardJobHost?.abortRemaining(),
    app: httpShutdownFor(app),
    drain: (options) => backgroundTasks.drain(options),
    closeDatabase,
  });
  process.exit(0);
}

process.on("SIGINT", () => { void shutdown("SIGINT"); });
process.on("SIGTERM", () => { void shutdown("SIGTERM"); });

console.log(`Backend running at http://localhost:${app.server!.port}`);

export type App = typeof app;
