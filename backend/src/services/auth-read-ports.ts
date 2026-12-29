// Read-side port over Better Auth-owned tables (`verification`, `user`,
// `account`, `invitation`). Auth-owned, not audit-owned: its consumers
// are the auth-event audit middleware, the invitation/setup/signup
// flows, and the ownership-transfer step-up. Slice 7 chose this
// repository (`db/repositories/auth-read.repository.ts`) over adding
// the callers to the Better Auth `getDb()` allowlist.

export interface AuthUserRow {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  banned: boolean | null;
  banExpires: Date | null;
  twoFactorEnabled: boolean | null;
  appRole: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface InvitationRow {
  id: string;
  organizationId: string;
  email: string;
  role: string | null;
  status: string;
  expiresAt: Date;
  createdAt: Date;
  inviterId: string;
}

/** Read-only surface over Better Auth-owned tables (`verification`,
 *  `user`, `account`, `invitation`) that the audit-event middleware and
 *  the signup/invitation flows need to attribute or validate
 *  before/without a session. Kept out of `AuditRepository` —
 *  a repo shouldn't own a table just because its consumer is
 *  audit-adjacent. */
export interface AuthReadRepository {
  /** `verification.value` for an identifier (reset-password token,
   *  2FA challenge identifier). Null when absent. */
  verificationValue(identifier: string): Promise<string | null>;
  /** `user.id` by exact (normalized) email, then by username — callers
   *  apply the ordering; each method is a single-point lookup. */
  findUserIdByEmail(email: string): Promise<string | null>;
  findUserIdByUsername(username: string): Promise<string | null>;

  /** `{id, email}` by exact email — the signup-intent "already exists"
   *  check needs the email back for its error paths. */
  findUserByEmail(email: string): Promise<{ id: string; email: string } | null>;
  /** `user.email` by id — the ownership-transfer step-up looks up the
   *  current owner's email to re-verify their password. */
  findUserEmailById(userId: string): Promise<string | null>;
  /** Full user row via `lower(email) = ?` — the invitation Google-link
   *  path needs ban/MFA/verified/image/appRole fields. */
  findUserByNormalizedEmail(email: string): Promise<AuthUserRow | null>;
  /** Full user row by id — paid signup completion re-checks ban/MFA on
   *  an already-created account before minting it a session. */
  findUserById(userId: string): Promise<AuthUserRow | null>;
  /** Any `account` row for provider+accountId (Google-sub uniqueness). */
  accountExistsByProvider(providerId: string, accountId: string): Promise<boolean>;
  /** Any account row id for a user — detects half-applied signups. */
  findAccountIdByUserId(userId: string): Promise<string | null>;
  /** account ⋈ user join for the Google identity — returns the fields
   *  the invitation session path needs (ban + MFA + email). */
  findGoogleAccountJoin(googleSub: string): Promise<{
    userId: string;
    email: string;
    banned: boolean | null;
    banExpires: Date | null;
    twoFactorEnabled: boolean | null;
  } | null>;

  findPendingInvitation(invitationId: string): Promise<InvitationRow | null>;
  findInvitation(invitationId: string): Promise<InvitationRow | null>;

  /** Global user count — the first-run "needs setup" probe. */
  countUsers(): Promise<number>;
}
