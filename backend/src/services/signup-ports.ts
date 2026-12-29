import type { SessionDeliveryPort } from "./session-provisioning.service";
// Ports for the signup slice (Slice 8): the wizard state machine
// (pending_user, signup_verification, signup_token, signup_intent,
// signup_intent_daily_count) lives behind SignupRepository; Better
// Auth provisioning writes (user/account/session/invitation) live behind
// AuthProvisioningRepository, while the `organization`/`member` rows
// provisioning creates stay with the org aggregate
// (OrganizationRepositoryPort, share-ports.ts). Read-side lookups
// on those same Better Auth tables stay on AuthReadRepository
// (auth-read-ports.ts) — a repo doesn't own a table just because its
// consumer is signup-adjacent.
//
// The signup services are module-level function collections (M6 —
// "existing module-function files stay functions"), so callers thread a
// `SignupDeps` bundle through as the first parameter, same convention
// as agent-tree.service.ts's `connection` param.
import type { UnitOfWork } from "./unit-of-work";
import type { AppSettingsRepository } from "./audit-ports";
import type { AuthReadRepository } from "./auth-read-ports";
import type { OrganizationRepositoryPort } from "./share-ports";
import type { InvitationAcceptanceTokenPort } from "./invitation-acceptance-token.service";

export interface SignupIntentRow {
  id: string;
  tokenHash: string;
  provider: string;
  email: string;
  name: string;
  googleSub: string | null;
  image: string | null;
  passwordHash: string | null;
  plan: string | null;
  status: string;
  stripeCheckoutSessionId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  accountCreatedUserId: string | null;
  accountCreatedOrganizationId: string | null;
  sessionIssuedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
}

export interface SignupVerificationRow {
  id: string;
  email: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
  usedAt: Date | null;
}

export interface SignupTokenRef {
  id: string;
  expiresAt: Date;
}

/** Fields the completion flow stamps onto a signup_intent row. */
export interface SignupIntentPatch {
  plan?: string;
  status?: string;
  stripeCheckoutSessionId?: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  passwordHash?: string | null;
  accountCreatedUserId?: string | null;
  accountCreatedOrganizationId?: string | null;
  updatedAt: Date;
}

/** Sole accessor for the five signup-wizard tables — one aggregate
 *  (the design's deliberate exception: they are one state machine, not
 *  five domains). The service layer keeps normalization, hashing, TTL
 *  policy, and quota arithmetic; SQL lives in the adapter.
 *
 *  `peek` vs `burn`/`claim` are deliberately separate operations — the
 *  signup-token gate validates BEFORE forwarding to Better Auth and
 *  only burns on downstream success; collapsing them would strand
 *  users on transient Better Auth failures. */
export interface SignupRepository {
  /** pending_user upsert guarded by the per-destination send budget
   *  (audit 2.1): resets the window when stale, increments when under
   *  cap, refuses (returns false) when the same-window count is at max.
   *  Atomic via INSERT ... ON CONFLICT ... setWhere. */
  claimPendingSend(params: {
    id: string;
    email: string;
    name: string;
    now: Date;
    pendingExpiresAt: Date;
    windowStartCutoff: Date;
    max: number;
  }): Promise<boolean>;

  // signup_verification
  deleteVerificationsForEmail(email: string): Promise<void>;
  insertVerification(row: {
    id: string;
    email: string;
    codeHash: string;
    attempts: number;
    expiresAt: Date;
    createdAt: Date;
  }): Promise<void>;
  deleteVerificationByEmailAndHash(email: string, codeHash: string): Promise<void>;
  findVerificationByEmail(email: string): Promise<SignupVerificationRow | null>;
  deleteVerificationById(id: string): Promise<void>;
  /** FIX-83: atomically spend one attempt on a live verification: one
   *  conditional UPDATE that adds 1 while `attempts < maxAttempts` and the
   *  row is unexpired, returning the code hash it was spent against; null
   *  when no attempt is left (or the row is gone or expired). */
  reserveVerificationAttempt(id: string, maxAttempts: number, now: Date): Promise<{ codeHash: string } | null>;
  /** FIX-83: atomic one-time redemption: deletes the row only if it still
   *  exists with `codeHash`, and reports whether this call deleted it. */
  redeemVerification(id: string, codeHash: string): Promise<boolean>;

  // signup_token — peek vs burn kept distinct (see ordering hazard above)
  insertSignupToken(row: {
    id: string;
    email: string;
    tokenHash: string;
    expiresAt: Date;
    createdAt: Date;
  }): Promise<void>;
  findSignupToken(email: string, tokenHash: string): Promise<SignupTokenRef | null>;
  deleteSignupTokenById(id: string): Promise<void>;
  deleteSignupToken(email: string, tokenHash: string): Promise<void>;
  /** Atomic delete-where-unexpired — the payment-first claim that closes
   *  the peek/create/burn race for Stripe signups. */
  claimSignupToken(email: string, tokenHash: string, now: Date): Promise<boolean>;

  // pending_user cleanup
  deletePendingUser(email: string): Promise<void>;

  /** Opportunistic sweep of all three wizard tables (called on the
   *  send-verification path in lieu of a cron). */
  purgeExpired(now: Date): Promise<void>;

  // signup_intent + signup_intent_daily_count
  /** INSERT ... ON CONFLICT increment of the daily quota bucket;
   *  returns the post-increment count so the service can apply the cap. */
  consumeDailyQuota(day: string): Promise<number>;
  insertIntent(row: {
    id: string;
    tokenHash: string;
    provider: string;
    email: string;
    name: string;
    googleSub?: string | null;
    image?: string | null;
    passwordHash?: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    expiresAt: Date;
  }): Promise<void>;
  findIntentByTokenHash(tokenHash: string): Promise<SignupIntentRow | null>;
  findIntentById(id: string): Promise<SignupIntentRow | null>;
  updateIntent(id: string, patch: SignupIntentPatch): Promise<void>;
  /** One-shot session claim: `UPDATE … SET session_issued_at = now WHERE
   *  id = ? AND session_issued_at IS NULL`. True only for the single
   *  caller that flipped it. Run inside `provisionTx` together with the
   *  session insert it authorizes, so a rolled-back insert releases it. */
  claimIntentSession(id: string, now: Date): Promise<boolean>;
  purgeExpiredIntents(now: Date): Promise<void>;
}

/** Better Auth provisioning writes — user/account/session inserts, the
 *  emailVerified flag Better Auth's API doesn't expose, invitation
 *  status flips, and the identity half of the user rollback. The
 *  `organization`/`member` rows the same flows create belong to the org
 *  aggregate (`OrganizationRepositoryPort.insertOrganization`/
 *  `insertMember`/`findMember`/`deleteMembershipsForUser`); both repos
 *  are bound into `provisionTx` so the writes stay one transaction.
 *  Reads-for-lookup stay on AuthReadRepository.
 *
 *  Methods are called both outside transactions and inside
 *  `provisionTx.run` — the Drizzle adapter binds to whatever executor
 *  it was constructed with, so tx-bound instances just work. */
export interface AuthProvisioningRepository {
  insertUser(row: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    image: string | null;
    appRole: string;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<void>;
  /** Sparse user update for the Google-invite link path (verify +
   *  backfill image + promote app_admin). */
  updateUser(
    id: string,
    patch: {
      emailVerified?: boolean;
      image?: string | null;
      appRole?: string;
      updatedAt: Date;
    },
  ): Promise<void>;
  /** `UPDATE user SET emailVerified = true WHERE email = ?` — the field
   *  Better Auth's updateUser API doesn't expose. */
  markEmailVerifiedByEmail(email: string): Promise<void>;

  insertAccount(row: {
    id: string;
    accountId: string;
    providerId: string;
    userId: string;
    password?: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<void>;
  insertSession(row: {
    id: string;
    token: string;
    userId: string;
    activeOrganizationId: string;
    expiresAt: Date;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<void>;

  /** SEC-09: consume an invitation inside the provisioning transaction:
   *  `pending → accepted` only while it is still pending, unexpired on the
   *  database clock, and still addressed to the same email, organization and
   *  role the caller read. Also drops its acceptance secret (SEC-02). True
   *  when exactly one row was claimed; false means a cancel, expiry, other
   *  acceptance or change won, and the caller must roll back. */
  claimPendingInvitation(claim: {
    invitationId: string;
    email: string;
    organizationId: string;
    role: string | null;
  }): Promise<boolean>;

  /** User rollback, part 1 — the user's sessions. The rollback helper
   *  then drops memberships via the org repo and finishes with
   *  `deleteUserIdentity`, keeping the explicit session → member →
   *  account → user order rather than relying on FK cascade ordering. */
  deleteUserSessions(userId: string): Promise<void>;
  /** User rollback, part 3 — account rows, then the user row. */
  deleteUserIdentity(userId: string): Promise<void>;
}

/** UnitOfWork bundle for provisioning transactions — the multi-table
 *  writes (manual account+org+session creation, Google-invite
 *  acceptance) run through this so they stay atomic. `orgs` is the
 *  tx-bound org repository for the `organization`/`member` rows. */
export type ProvisioningUnitOfWork = UnitOfWork<{
  provisioning: AuthProvisioningRepository;
  orgs: OrganizationRepositoryPort;
  /** Tx-bound signup repository — paid-signup completion claims the
   *  intent's one session (`claimIntentSession`) in the same transaction
   *  as the session insert. */
  signup: SignupRepository;
}>;

/** Everything the signup-slice module functions + route services need,
 *  threaded as the first parameter. Built once at the composition root
 *  (`makeSignupDeps` in db/signup-deps.ts). */
export interface SignupDeps {
  sessionDelivery: SessionDeliveryPort;
  signup: SignupRepository;
  authRead: AuthReadRepository;
  provisioning: AuthProvisioningRepository;
  appSettings: AppSettingsRepository;
  orgs: OrganizationRepositoryPort;
  provisionTx: ProvisioningUnitOfWork;
  /** SEC-02: the invitation acceptance secret's hash store. */
  invitationTokens: InvitationAcceptanceTokenPort;
}
