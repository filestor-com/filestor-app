// Narrow ports for the shares/publish slice. Same pattern as
// root-ports.ts / agent-ports.ts — production Drizzle adapters satisfy
// these; tests substitute in-memory fakes.
import type { Root } from "../types";
import type { AccountSecurityAuditEmit, SecurityAuditActor } from "./security-audit-ports";
import type { UnitOfWork } from "./unit-of-work";
import type { TransactionDeadline } from "../utils/custom-hostname-lifecycle";
import type { BillingAssociationWriter, SubscriptionObservation, BillingHandoffRegistration, BillingHandoffObservation, PaidSignupBillingAssociation } from "./billing-ports";

/** The row stored on disk. `tokenHash` replaces the plaintext `token`
 *  column (migration 0025; `tokenHash` became NOT NULL in 0033). The
 *  physical `token` column is retained one release for rolling-deploy
 *  safety but absent from the Drizzle schema — no code path can read
 *  it; a follow-up migration drops it. Callers that emit JSON to the
 *  client should use the presenter DTOs instead, which omit the
 *  hash and carry the actual share URL. */
export type ShareRecord = {
  id: string;
  organizationId: string;
  rootId: string;
  filePath: string;
  downloadFilename: string;
  tokenHash: string;
  createdByUserId: string;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  accessCount: number;
  lastAccessedAt: Date | null;
  /** 'download' = legacy 302-to-presigned-bytes share; 'page' = a public
   *  rendered Markdown page (Notes "Publish to web"). Added in migration
   *  0026; pre-0026 rows read back as 'download'. */
  kind: ShareKind;
  /** Optional pretty-alias note slug for page shares. NULL for downloads. */
  pageSlug: string | null;
};

export type ShareKind = "download" | "page";

/** Joined publish_profile × share_token × root hit for the public
 *  pretty-alias routes (by-slug / by-domain). The routing columns ride
 *  along so the service can apply the routable check without a second
 *  query. */
export interface ProfileAliasHit {
  share: ShareRecord;
  root: Root;
  customDomainVerifiedAt: Date | null;
  customDomainCloudflareHostnameId: string | null;
  customDomainCloudflareStatus: string | null;
  customDomainCloudflareSslStatus: string | null;
  customDomainCloudflareError: string | null;
}

/** Sole accessor for `share_token` (M3-style): SharesService keeps token
 *  hashing + validity/error collapsing; every read/write of the table
 *  routes through here. */
export interface ShareRepositoryPort {
  insert(row: ShareRecord): Promise<void>;
  /** Shares created by `userId` in `organizationId`, newest first
   *  (includes revoked + expired). */
  listForUser(organizationId: string, userId: string): Promise<ShareRecord[]>;
  /** Every share in `organizationId` whoever created it, newest first
   *  (both kinds, includes revoked + expired). */
  listForOrganization(organizationId: string): Promise<ShareRecord[]>;
  /** Not revoked AND (no expiry OR expiry after `now`), org-scoped,
   *  newest first. */
  listActiveForPath(organizationId: string, filePath: string, now: Date): Promise<ShareRecord[]>;
  findByIdForOrg(id: string, organizationId: string): Promise<ShareRecord | null>;
  /** Revoke `id` only while it is unrevoked; true exactly when this call
   *  revoked it. */
  setRevoked(id: string, now: Date): Promise<boolean>;
  /** Revoke every live (unrevoked, unexpired) link of either kind in
   *  `organizationId` whose `filePath` is `path` or, with `descendants`,
   *  lies under `path/`, in one statement; returns the rows it revoked
   *  (FIX-7). */
  revokeLiveAtOrUnder(organizationId: string, path: string, descendants: boolean, now: Date): Promise<ShareRecord[]>;
  /** Undo `revokeLiveAtOrUnder` for `ids`: un-revokes only rows still
   *  carrying exactly `revokedAt` (FIX-7). */
  restoreRevoked(ids: string[], revokedAt: Date): Promise<void>;
  /** Token lookup joined to the pinned root. Matches `tokenHash` only —
   *  the legacy plaintext fallback was removed in migration 0033 (the
   *  `token` column itself is dropped by a follow-up migration). */
  findByTokenWithRoot(
    tokenHash: string,
  ): Promise<{ share: ShareRecord; root: Root } | null>;
  /** Atomic `access_count + 1` + `last_accessed_at = now` — no
   *  read-modify-write race under concurrent downloads. */
  incrementAccess(id: string, now: Date): Promise<void>;
  /** pageSlugs already occupied among a publisher's LIVE page shares. */
  listOccupiedPageSlugs(userId: string, slugs: string[]): Promise<string[]>;
  /** Page shares created by `userId` in `organizationId`, newest first. */
  listPages(organizationId: string, userId: string): Promise<ShareRecord[]>;
  /** Pretty-alias resolution: profile.slug match joined to a live page
   *  share + pinned root. Predicates mirror consumeWithRoot (live page,
   *  unexpired, unrevoked). */
  findPageByProfileSlug(userSlug: string, pageSlug: string): Promise<ProfileAliasHit | null>;
  /** Custom-domain alias: VERIFIED customDomain match joined to a live
   *  page share + pinned root. */
  findPageByVerifiedDomain(domain: string, pageSlug: string): Promise<ProfileAliasHit | null>;
}

/** The `publish_profile` selection the service maps into PublishProfile. */
export interface PublishProfileRecord {
  userId: string;
  slug: string;
  siteTitle: string | null;
  theme: string;
  accent: string | null;
  font: string;
  colorScheme: string;
  showFooter: boolean;
  customDomain: string | null;
  customDomainVerificationToken: string | null;
  customDomainVerifiedAt: Date | null;
  customDomainCloudflareHostnameId: string | null;
  customDomainCloudflareStatus: string | null;
  customDomainCloudflareSslStatus: string | null;
  customDomainCloudflareOwnershipRecordName: string | null;
  customDomainCloudflareOwnershipRecordValue: string | null;
  customDomainCloudflareLastCheckedAt: Date | null;
  customDomainCloudflareError: string | null;
}

/** H/2 account-audience sink (B/4) for user-global publishing changes, made
 *  by a browser session or an API-token principal. Never the organization
 *  audit feed. Binding is not authorization: the route has already
 *  authorized the actor. */
export interface PublishAccountAuditPort {
  bindAccount(actor: SecurityAuditActor): AccountSecurityAuditEmit;
}

/** Sole accessor for `publish_profile`. Slug/domain uniqueness races
 *  surface as constraint violations (23505) for the service to map. */
export interface PublishProfileRepositoryPort {
  getProfile(userId: string): Promise<PublishProfileRecord | null>;
  findOwnerBySlug(slug: string): Promise<{ userId: string } | null>;
  /** Insert-or-update the user's handle (conflict target: userId). Only for
   *  an explicit handle change; implicit bootstrap uses insertProfileIfAbsent. */
  upsertSlug(userId: string, slug: string, now: Date): Promise<void>;
  /** Implicit first-use bootstrap: insert a profile row only if neither this
   *  user's row nor this slug exists. Never updates an existing row, so a
   *  concurrent bootstrap or explicit handle change always survives.
   *  Resolves true exactly when THIS call inserted the row (H/2 audits the
   *  bootstrap only then). */
  insertProfileIfAbsent(userId: string, slug: string, now: Date): Promise<boolean>;
  updateTemplate(
    userId: string,
    template: {
      siteTitle: string | null;
      theme: string;
      accent: string | null;
      font: string;
      colorScheme: string;
      showFooter: boolean;
    },
    now: Date,
  ): Promise<void>;
  findVerifiedDomainOwner(domain: string): Promise<{ userId: string } | null>;
  /** Slugs already taken (for ensureProfile's candidate scan). */
  listOccupiedSlugs(slugs: string[]): Promise<string[]>;
}

/** The verification epoch a refresh started from (docs/design/
 *  publishing-custom-hostname-reconciliation.md section 5, rule 3). A save,
 *  clear, re-save or re-verify changes the token or the verified time, so a
 *  write pinned to an older epoch matches no row. */
export type CustomDomainEpoch = { domain: string; token: string; verifiedAt: Date };

/** The Cloudflare routing fields a refresh persists. */
export type CustomDomainRoutingState = {
  customDomainCloudflareHostnameId: string | null;
  customDomainCloudflareStatus: string | null;
  customDomainCloudflareSslStatus: string | null;
  customDomainCloudflareOwnershipRecordName: string | null;
  customDomainCloudflareOwnershipRecordValue: string | null;
  customDomainCloudflareError: string | null;
};

/** The full custom-domain column set a different-domain save or a clear
 *  writes. It never creates a claim: `verifiedAt` and the hostname ID are
 *  always null there (rule 3). */
export type CustomDomainColumns = {
  customDomain: string | null;
  customDomainVerificationToken: string | null;
  customDomainVerifiedAt: Date | null;
  customDomainCloudflareHostnameId: string | null;
  customDomainCloudflareStatus: string | null;
  customDomainCloudflareSslStatus: string | null;
  customDomainCloudflareOwnershipRecordName: string | null;
  customDomainCloudflareOwnershipRecordValue: string | null;
  customDomainCloudflareLastCheckedAt: Date | null;
  customDomainCloudflareError: string | null;
};

/** Transaction-bound `publish_profile` access: the J/4.6 bound (reviewed)
 *  token saves (docs/design/api-token-account-action-descriptors.md §4.5,
 *  decision 41) and every writer of the custom-domain claim columns
 *  (publishing-custom-hostname-reconciliation.md section 5.1). Every method
 *  runs on the one transaction of a PublishProfileUnitOfWork; the service
 *  owns the decisions, the comparison and the refusal. Uniqueness races
 *  surface as 23505 for the service to map. */
export interface PublishProfileTransactionPort extends Pick<PublishProfileRepositoryPort,
  "getProfile" | "findOwnerBySlug" | "insertProfileIfAbsent" | "listOccupiedSlugs" | "findVerifiedDomainOwner"> {
  /** The user's row `FOR UPDATE`, or null when absent (locks nothing). */
  lockProfile(userId: string): Promise<PublishProfileRecord | null>;
  /** Compare-and-set handle change: `UPDATE … SET slug WHERE user_id AND
   *  slug = expected`; true exactly when one row changed. */
  updateSlugIfCurrent(userId: string, expected: string, slug: string, now: Date): Promise<boolean>;
  /** First explicit handle: `INSERT … ON CONFLICT (user_id) DO NOTHING
   *  RETURNING`; false means a concurrent profile insert won. A slug held by
   *  another user still raises 23505. */
  insertSlugIfNoProfile(userId: string, slug: string, now: Date): Promise<boolean>;
  /** A different-domain save or a clear, on the locked row: the full
   *  custom-domain column set, claim-free. */
  updateCustomDomain(userId: string, cols: CustomDomainColumns, now: Date): Promise<void>;
  /** A same-domain save, on the locked row: a no-op on every claim column;
   *  writes only `updated_at`. */
  touchProfile(userId: string, now: Date): Promise<void>;
  /** The verified mark, conditional on the expected domain and token. The
   *  unit of work runs it only under the hostname lock. */
  markDomainVerified(userId: string, domain: string, token: string, now: Date): Promise<boolean>;
  /** Epoch-pinned routing persist; true exactly when a row matched. */
  persistRoutingState(userId: string, epoch: CustomDomainEpoch, state: CustomDomainRoutingState, now: Date): Promise<boolean>;
  /** Epoch-pinned routing error (error and `last_checked_at` only). */
  persistRoutingError(userId: string, epoch: CustomDomainEpoch, message: string, now: Date): Promise<boolean>;
  /** Epoch- and ID-pinned: clears the stored hostname ID and the stale
   *  routing fields, then writes the retryable error (rule 4). */
  clearTeardownRouting(userId: string, epoch: CustomDomainEpoch, hostnameId: string, message: string, now: Date): Promise<boolean>;
}

/** `run` is the J/4.6 bound handle save's plain transaction. `runWithin` is
 *  a transaction with a TOTAL deadline over checkout and every statement
 *  (decision R22); with `hostnameLock` it takes that hostname's advisory
 *  lock first. Busy outcomes raise CustomDomainBusyError and roll back. */
export interface PublishProfileUnitOfWork extends UnitOfWork<{ readonly profiles: PublishProfileTransactionPort }> {
  runWithin<T>(
    deadline: TransactionDeadline,
    fn: (repos: { readonly profiles: PublishProfileTransactionPort }) => Promise<T>,
    options?: { hostnameLock?: string },
  ): Promise<T>;
}

/** The outcome of one custom-domain check-budget charge. */
export type CustomDomainCheckCharge = { allowed: true } | { allowed: false; retryAfter: number };

/** The per-user custom-domain check budget (docs/design/
 *  api-token-publishing-domain.md decision 3a). `charge` atomically consumes
 *  one unit of the user's fixed window, or refuses without consuming when
 *  `maximum` units are already used, in its own short transaction ending by
 *  `deadline` (a timeout or unavailable pool is CustomDomainBusyError). The
 *  window and `retryAfter` (whole seconds) use the database clock. */
export interface CustomDomainCheckBudgetPort {
  charge(
    userId: string,
    limit: { readonly maximum: number; readonly windowSeconds: number },
    deadline: TransactionDeadline,
  ): Promise<CustomDomainCheckCharge>;
}

/** The org row's Stripe billing mirror columns plus the raw `metadata`
 *  JSON (plan-gate's source of truth). One read serves the billing
 *  summary, mirror, and plan-merge call sites. */
export interface OrgBillingRow {
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: Date | null;
  metadata: string | null;
}

/** Minimal billing shape the post-signIn subscription gate evaluates —
 *  exactly the two columns `orgBillingRequiresSubscription` reads. */
export type UserOrgBilling = Pick<
  OrgBillingRow,
  "stripeCustomerId" | "subscriptionStatus"
>;

/** Member-read + org-row surface of the org aggregate. Lands early for
 *  publish.service's publisherCanRead check (fail-closed when the
 *  publisher has left the org); the org-row/`stripe_*`/member-write
 *  surface landed in slice 9, and the provisioning org/member inserts
 *  (bound into `ProvisioningUnitOfWork`) moved here from
 *  AuthProvisioningRepository. */
export interface OrganizationRepositoryPort {
  registerBillingHandoff(input: BillingHandoffRegistration): Promise<void>;
  openBillingHandoff(id: string, sessionId: string): Promise<void>;
  failBillingHandoff(id: string): Promise<void>;
  observeBillingHandoff(input: BillingHandoffObservation): Promise<void>;
  recordPaidSignupAssociation(organizationId: string, input: PaidSignupBillingAssociation): Promise<void>;
  /** The member's role in the org, or null when not a member. */
  memberRole(organizationId: string, userId: string): Promise<string | null>;
  /** All members on the org (incl. owner) — the downgrade gate's
   *  "teammates exist" check. */
  countMembers(organizationId: string): Promise<number>;
  /** Every org the user belongs to (orgId + role) — or just one org's
   *  row when `organizationId` is given. The audit-auth middleware uses
   *  this to fan a session-level event out to the user's orgs. */
  listMemberships(
    userId: string,
    organizationId?: string,
  ): Promise<Array<{ organizationId: string; role: string }>>;
  /** Global org count — the setup-finalize "first org" gate. */
  countOrganizations(): Promise<number>;
  /** Display name for the post-accept welcome screen; null when the
   *  org row is missing. */
  orgName(organizationId: string): Promise<string | null>;

  // --- slice 9: org-row reads ---
  /** Raw `metadata` JSON blob — `parsePlanMetadata` stays in the
   *  service layer; the repo just returns the column. */
  metadata(organizationId: string): Promise<string | null>;
  /** The Stripe mirror columns + metadata in one read. */
  billingRow(organizationId: string): Promise<OrgBillingRow | null>;
  /** `billingRow` with the organization row FOR UPDATE until commit; only
   *  meaningful inside an `OrgUnitOfWork`. Member INSERTs wait on it. */
  lockBillingRow(organizationId: string): Promise<OrgBillingRow | null>;
  /** Billing mirror columns for EVERY org the user belongs to — the
   *  post-signIn subscription gate's single-JOIN read (organization
   *  ⨝ member on user_id). One query regardless of org count. */
  listUserOrgsBilling(userId: string): Promise<UserOrgBilling[]>;
  /** Resolve a Stripe customer id back to its org. The UNIQUE INDEX on
   *  `organization.stripe_customer_id` makes this unambiguous. */
  findByStripeCustomerId(
    stripeCustomerId: string,
  ): Promise<{ id: string } | null>;

  // --- slice 9: org-row writes ---
  // Each takes its MED-489 ledger label; migration 0053's trigger captures
  // the written association into the immutable history in the same
  // transaction (docs/design/workspace-deletion-billing-evidence.md §3.2).
  // Every production caller passes its label (pinned by
  // billing-association-ledger.test.ts); only test fixtures that seed billing
  // state omit it, and the trigger then records `unlabeled`.
  setStripeCustomerId(organizationId: string, customerId: string, writer?: BillingAssociationWriter): Promise<void>;
  /** Webhook/refresh mirror update (persistSubscriptionState). */
  setSubscriptionState(
    organizationId: string,
    state: {
      stripeSubscriptionId: string | null;
      subscriptionStatus: string | null;
      currentPeriodEnd: Date | null;
    },
    writer?: BillingAssociationWriter,
  ): Promise<void>;
  /** MED-489 §3.3: append this provider status to every organization whose
   *  history already holds the subscription. Never adds an association,
   *  writes no organization row and takes no organization lock. */
  recordSubscriptionObservation(observation: SubscriptionObservation, writer: BillingAssociationWriter): Promise<void>;
  /** One-shot billing linkage for the deferred-signup attach — stamps
   *  the customer id, subscription mirror, and (optionally) merged plan
   *  metadata in a single UPDATE so the plan gate sees the tier
   *  immediately. */
  attachStripeBilling(
    organizationId: string,
    cols: {
      stripeCustomerId: string;
      stripeSubscriptionId: string;
      subscriptionStatus: string;
      currentPeriodEnd: Date | null;
      metadata?: string;
    },
    writer?: BillingAssociationWriter,
  ): Promise<boolean>;
  /** Replace the org's metadata blob — the PUT /plan writer. The
   *  read-modify-write variant for concurrent webhook safety is
   *  `syncPlanMetadata` via `OrgUnitOfWork`. */
  setMetadata(organizationId: string, metadata: string): Promise<void>;

  // --- slice 9: seats + ownership ---
  /** Members + pending invitations unexpired at `now` — the plan-gate seat
   *  cap (a pending invite consumes a seat so rapid-fire invites can't race
   *  the cap; an expired one can't be accepted, so it holds none). */
  countSeats(organizationId: string, now: Date): Promise<number>;

  // --- provisioning: org/member rows written inside `provisionTx` ---
  /** Personal-workspace org row for paid signup completion. */
  insertOrganization(row: {
    id: string;
    name: string;
    slug: string;
    createdAt: Date;
  }): Promise<void>;
  insertMember(row: {
    id: string;
    organizationId: string;
    userId: string;
    role: string;
    createdAt: Date;
  }): Promise<void>;
  /** Member-row existence check — the Google-invite accept's dedupe
   *  read, run on the tx-bound instance before `insertMember`. */
  findMember(
    organizationId: string,
    userId: string,
  ): Promise<{ id: string } | null>;
  /** User rollback, part 2 — every membership row for the user (see
   *  `rollbackProvisionedUser`). */
  deleteMembershipsForUser(userId: string): Promise<void>;
}

/** Root-pinned public download metadata and signing capability. */
export interface PublicShareStoragePort {
  headObjectSizeForRoot(root: Root, path: string): Promise<number | null>;
  getDownloadUrlForRoot(root: Root, path: string, filename: string, expiresInSeconds: number): Promise<string>;
}
