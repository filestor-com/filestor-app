import { atomicOrganizationDeletion } from './auth/plugins/atomic-organization-deletion';
import { planCheckedInvitationAcceptance } from './auth/plugins/invitation-acceptance';
import type { SessionOrganizationDeletionService } from './services/session-organization-deletion.service';
import { ApiTokenAuthProvenanceAdapter } from "./auth/api-token-auth-provenance";
import { ApiTokenIssuanceCompletionAdapter } from "./auth/api-token-issuance-completion";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import type { DBAdapter } from "better-auth/adapters";
import { admin, username, twoFactor } from "better-auth/plugins";
import { twoFactorOAuthHook } from "./auth/plugins/two-factor-oauth-hook";
import { appRoleIntegrity, protectedUserFields } from "./auth/plugins/app-role-integrity";
import { subscriptionRequiredHook } from "./auth/plugins/subscription-required-hook";
import type { SubscriptionGateDeps } from "./auth/plugins/subscription-required-hook";
import { passwordResetRecovery } from "./auth/plugins/password-reset-recovery";
import type { PasswordResetRecoveryService } from "./services/password-reset-recovery.service";
import { Resend } from "resend";
import { getDb } from "./db/database";
import { ac, roles } from "./permissions";
import { member as memberTable, organization as organizationTable, user as userTable } from "./db/auth-schema";
import { and, asc, count, eq } from "drizzle-orm";
import { allowDevEmailLogging } from "./security";
import { decryptSecret, encryptSecret } from "./security/secret-crypto";
import { appRoleForIdentity, personalWorkspaceIdentity } from "./services/account-provisioning-policy.service";
import type { InvitationAcceptanceTokenService } from "./services/invitation-acceptance-token.service";
import type { InvitationMembershipService } from "./services/invitation-membership.service";

export const DEFAULT_APP_URL = "http://localhost:30000";
const DEFAULT_LOOPBACK_APP_URL = "http://127.0.0.1:30000";
const DEFAULT_AUTH_URL = "http://localhost:40000";

/** Resolved frontend origin with any trailing slash stripped, so callers
 *  can concatenate `/path` segments without producing `//path`. */
export function appBaseUrl(): string {
  return (process.env.APP_URL ?? DEFAULT_APP_URL).replace(/\/$/, "");
}

/** SEC-02: the emailed accept link. The acceptance secret goes in the
 *  fragment so it never reaches a server log or a Referer header; the accept
 *  page reads it client-side. */
export function invitationAcceptUrl(invitationId: string, acceptanceToken: string): string {
  return `${appBaseUrl()}/accept-invitation/${encodeURIComponent(invitationId)}#token=${encodeURIComponent(acceptanceToken)}`;
}

/** FIX-77: Better Auth's cookie prefix on https deployments. */
export const HOST_ONLY_AUTH_COOKIE_PREFIX = "__Host-better-auth";

/** Public backend/auth origin used in OAuth callbacks. Must match the
 *  Authorized redirect URI configured in Google Cloud exactly. */
export function authBaseUrl(): string {
  return (process.env.BETTER_AUTH_URL ?? DEFAULT_AUTH_URL).replace(/\/$/, "");
}

const SIGNUP_GATE_TTL_MS = 10_000;
const DEFAULT_FROM_EMAIL = "Filestor <noreply@filestor.app>";
const DEV_USER_ID = "00000000-0000-0000-0000-000000000001";
const DEV_USER_EMAIL = "local@filestor.local";
const DEV_USER_NAME = "Local User";
const DEV_USERNAME = "local";
const DEV_ORG_ID = "00000000-0000-0000-0000-000000000101";
const DEV_ORG_NAME = "Local Development Org";
const DEV_ORG_SLUG = "local-development-org";
const DEV_MEMBER_ID = "00000000-0000-0000-0000-000000000201";

// --- Email transport (injectable for tests) ---
export type EmailSender = (to: string, subject: string, html: string) => Promise<void>;

let sendEmailOverride: EmailSender | null = null;
const suppressedVerificationEmails = new Set<string>();

export function setEmailSender(sender: EmailSender): void {
  sendEmailOverride = sender;
}

export function suppressNextVerificationEmailFor(email: string): void {
  suppressedVerificationEmails.add(email.trim().toLowerCase());
}

export function getAllowedOrigins(): string[] {
  // APP_URL stays the canonical frontend URL used for generated links.
  // APP_TRUSTED_ORIGINS adds alternate frontend origins (for example both
  // https://filestor.com and https://www.filestor.com) that are allowed to
  // initiate Better Auth flows and make credentialed API requests.
  const configuredOrigins = [
    process.env.APP_URL,
    ...(process.env.APP_TRUSTED_ORIGINS ?? "").split(","),
  ]
    .map(normalizeHttpOrigin)
    .filter((origin): origin is string => origin !== null);

  // In production, trust only explicitly configured public origins. The
  // localhost defaults are appended for dev/test only — including them in
  // the prod CORS allowlist lets anything bound to the victim's localhost
  // issue credentialed requests against the backend.
  const isProd = process.env.NODE_ENV === "production";
  if (isProd) {
    return Array.from(new Set(configuredOrigins));
  }
  const defaultOrigins = [
    ...configuredOrigins,
    DEFAULT_APP_URL,
    DEFAULT_LOOPBACK_APP_URL,
  ];
  return Array.from(new Set(defaultOrigins));
}

function normalizeHttpOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function getTrustedOrigins(): string[] {
  return getAllowedOrigins().filter((origin) => origin !== "*");
}

export function isAuthEnabled(): boolean {
  return process.env.AUTH_ENABLED !== "false";
}

export function isGoogleAuthEnabled(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function getGoogleSocialProviders() {
  if (!isGoogleAuthEnabled()) {
    return undefined;
  }

  return {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      // Normal /login Google OAuth must not auto-create users. Paid public
      // signup goes through /api/signup/google/*, and invitation acceptance
      // opts in explicitly with requestSignUp.
      disableImplicitSignUp: true,
      // Every Google sign-in goes through the authorization-code redirect
      // and /callback/google, where two-factor-oauth-hook enforces MFA.
      // Better Auth's /sign-in/social ID-token branch would mint a session
      // inline from a client-supplied Google ID token, outside that
      // challenge (MED-549). Nothing in Filestor uses it, so it stays off.
      // See docs/design/oauth-idtoken-mfa.md.
      disableIdTokenSignIn: true,
    },
  };
}

async function sendAuthEmail(opts: {
  to: string;
  subject: string;
  html: string;
  /** Optional plain-text alternative. Callers that already render a clean
   *  text version should pass it; otherwise we strip tags from the html. */
  text?: string;
  devLabel: string;
  url: string;
}): Promise<void> {
  if (sendEmailOverride) {
    await sendEmailOverride(opts.to, opts.subject, opts.html);
    return;
  }

  // Prefer the Cloudflare Email REST API if it's configured — that's our
  // primary outbound channel (signup verification codes use it too). Falls
  // back to Resend or dev-stdout logging if not set up.
  if (
    process.env.CLOUDFLARE_ACCOUNT_ID &&
    process.env.CLOUDFLARE_API_TOKEN &&
    process.env.FROM_EMAIL
  ) {
    try {
      const { sendEmail } = await import("./services/email-dispatcher.service");
      await sendEmail({
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text ?? stripOurTemplateHtml(opts.html),
      });
      return;
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err));
    }
  }

  if (!process.env.RESEND_API_KEY) {
    if (!allowDevEmailLogging()) {
      throw new Error("RESEND_API_KEY must be configured outside local development to send auth emails safely");
    }
    console.log(`[dev] ${opts.devLabel} for ${opts.to}: ${opts.url}`);
    return;
  }

  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: process.env.FROM_EMAIL ?? DEFAULT_FROM_EMAIL,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
  });
}

/** Regex-based HTML → plain text fallback for the Worker's `text` field.
 *
 *  ⚠️  ONLY safe for HTML we generated ourselves (Better Auth's link emails,
 *  our email-templates output). Never call this on user-supplied HTML — it
 *  does not sanitize against malicious markup (just strips tags) and is not
 *  a security boundary. */
function stripOurTemplateHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function ensureDevAuthContext() {
  const db = getDb();
  const now = new Date();

  let devUser = await db
    .select()
    .from(userTable)
    .where(eq(userTable.id, DEV_USER_ID))
    .limit(1)
    .then((rows) => rows[0]);

  if (!devUser) {
    devUser = await db
      .insert(userTable)
      .values({
        id: DEV_USER_ID,
        name: DEV_USER_NAME,
        email: DEV_USER_EMAIL,
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
        role: "owner",
        banned: false,
        banReason: null,
        banExpires: null,
        username: DEV_USERNAME,
        displayUsername: DEV_USERNAME,
      })
      .returning()
      .then((rows) => rows[0]!);
  }

  let devOrg = await db
    .select()
    .from(organizationTable)
    .where(eq(organizationTable.id, DEV_ORG_ID))
    .limit(1)
    .then((rows) => rows[0]);

  if (!devOrg) {
    devOrg = await db
      .insert(organizationTable)
      .values({
        id: DEV_ORG_ID,
        name: DEV_ORG_NAME,
        slug: DEV_ORG_SLUG,
        logo: null,
        createdAt: now,
        metadata: null,
      })
      .returning()
      .then((rows) => rows[0]!);
  }

  let devMember = await db
    .select()
    .from(memberTable)
    .where(and(
      eq(memberTable.userId, DEV_USER_ID),
      eq(memberTable.organizationId, DEV_ORG_ID),
    ))
    .limit(1)
    .then((rows) => rows[0]);

  if (!devMember) {
    devMember = await db
      .insert(memberTable)
      .values({
        id: DEV_MEMBER_ID,
        organizationId: DEV_ORG_ID,
        userId: DEV_USER_ID,
        role: "owner",
        createdAt: now,
      })
      .returning()
      .then((rows) => rows[0]!);
  }

  return {
    user: {
      ...devUser,
      role: "owner",
      username: devUser.username ?? DEV_USERNAME,
    },
    session: {
      id: "dev-session",
      expiresAt: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
      token: null,
      createdAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: "AUTH_DISABLED",
      userId: DEV_USER_ID,
      activeOrganizationId: DEV_ORG_ID,
      impersonatedBy: null,
    },
    member: devMember,
    organizationId: DEV_ORG_ID,
    organization: devOrg,
  };
}

// --- Sign-up gate (expiring email allowlist) ---
const allowedSignUpEmails = new Map<string, string>();

export function allowSignUpFor(email: string): void {
  const nonce = crypto.randomUUID();
  allowedSignUpEmails.set(email, nonce);
  setTimeout(() => {
    // Only delete if it's still the same nonce (a newer call may have replaced it)
    if (allowedSignUpEmails.get(email) === nonce) {
      allowedSignUpEmails.delete(email);
    }
  }, SIGNUP_GATE_TTL_MS);
}

// --- Org-creation gate (for setup flow) ---
const allowedOrgCreatorIds = new Set<string>();

export function allowOrgCreationFor(userId: string): void {
  allowedOrgCreatorIds.add(userId);
  setTimeout(() => allowedOrgCreatorIds.delete(userId), SIGNUP_GATE_TTL_MS);
}

async function canCreateOrganization(userId: string | null | undefined): Promise<boolean> {
  if (!userId) {
    return false;
  }

  if (allowedOrgCreatorIds.has(userId)) {
    allowedOrgCreatorIds.delete(userId);
    return true;
  }

  const db = getDb();
  const memberships = await db
    .select()
    .from(memberTable)
    .where(eq(memberTable.userId, userId));

  // Allow any signed-in user to create their first organization
  // (standard SaaS model: sign up, then create your team).
  if (memberships.length === 0) {
    return true;
  }

  const elevatedMembership = memberships.some((member) => member.role === "admin" || member.role === "owner");
  return elevatedMembership;
}

/**
 * Resolves `BETTER_AUTH_SECRET`. In production an unset/short secret is fatal:
 * Better Auth uses this value to sign session cookies, derive HMACs for
 * password-reset / email-verification tokens, and gate other authenticated
 * server-side operations. Booting without it (Better Auth would happily fall
 * back to a generated per-process default) silently invalidates every session
 * on restart and weakens every signed artifact. We mirror the
 * `FILESTOR_DATA_KEY` "production must have an explicit value" contract.
 *
 * Dev keeps the soft fallback so `bun run dev` works without env setup.
 */
export function loadBetterAuthSecret(): string | undefined {
  const raw = process.env.BETTER_AUTH_SECRET?.trim();
  if (raw) {
    // 32 bytes of entropy minimum — matches the better-auth recommendation
    // for HMAC keys derived from this value.
    if (raw.length < 32) {
      throw new Error(
        "BETTER_AUTH_SECRET is too short (need at least 32 characters of random entropy)",
      );
    }
    return raw;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "BETTER_AUTH_SECRET must be set in production. Generate one with: openssl rand -base64 32",
    );
  }
  // Dev: returning undefined lets better-auth fall back to its built-in
  // ephemeral default. A noisy warning makes the consequence obvious.
  console.warn(
    "WARNING: BETTER_AUTH_SECRET not set — better-auth will use a per-process " +
    "default. Sessions and signed tokens will be invalidated on every restart. " +
    "Set BETTER_AUTH_SECRET before running in any non-dev environment.",
  );
  return undefined;
}

/** Filestor-declared Better Auth user fields. Every `input: false` entry is
 *  Filestor-owned privileged state: besides Better Auth's own input
 *  filtering, `appRoleIntegrity` refuses it on the admin plugin's
 *  create-user/update-user `data` record (which ignores `input`).
 *  See docs/design/app-role-integrity.md. */
export const FILESTOR_USER_FIELDS = {
  appRole: {
    type: "string",
    defaultValue: "user",
    // Operator-only field. Never accept it from the client — nor from a
    // Better Auth admin (see appRoleIntegrity).
    input: false,
  },
  // Mirror the twoFactor plugin's schema declaration so the field
  // reliably ships in session responses, which the account page
  // reads to render the Enabled/Disabled badge. Only the twoFactor
  // plugin's proof-gated enable/disable flows may change it.
  twoFactorEnabled: {
    type: "boolean",
    defaultValue: false,
    input: false,
  },
} as const;

export interface ApiTokenAuthComposition {
  provenance(): ApiTokenAuthProvenanceAdapter | undefined;
  completion(): ApiTokenIssuanceCompletionAdapter | undefined;
}
/** Shared production entry point: both wrappers run before betterAuth captures
 * endpoint maps. Undefined is the unchanged/default-off production behavior. */
export function configureApiTokenManagementAuth<T extends BetterAuthOptions>(options: T, composition?: ApiTokenAuthComposition): T {
  return composition ? ApiTokenIssuanceCompletionAdapter.configure(
    ApiTokenAuthProvenanceAdapter.configure(options, composition.provenance), composition.completion) as T : options;
}
export function createAuth(deps: {
  subscriptionGate: SubscriptionGateDeps;
  sessionOrganizationDeletion?: SessionOrganizationDeletionService;
  apiTokenIssuance?: ApiTokenAuthComposition;
  invitationAcceptanceTokens: InvitationAcceptanceTokenService;
  /** FIX-9: the plan-checked membership step of `accept-invitation`. */
  invitationMembership: InvitationMembershipService;
  passwordResetRecovery: PasswordResetRecoveryService;
  securityDatabase: (options: BetterAuthOptions) => DBAdapter;
}) {
  const db = getDb();
  const googleProviders = getGoogleSocialProviders();
  const { invitationAcceptanceTokens } = deps;

  // Backup-code encryption must use exactly the key Better Auth would
  // (including its dev default when BETTER_AUTH_SECRET is unset), so read
  // it from the built auth context rather than re-deriving it.
  let authContext: Promise<{ secretConfig: Parameters<typeof symmetricEncrypt>[0]["key"] }> | undefined;
  const authSecretKey = async () => {
    if (!authContext) throw new Error("auth context not ready");
    return (await authContext).secretConfig;
  };
  const auth = betterAuth(configureApiTokenManagementAuth({
    database: deps.securityDatabase,
    baseURL: authBaseUrl(),
    secret: loadBetterAuthSecret(),
    ...(googleProviders ? { socialProviders: googleProviders } : {}),
    emailAndPassword: {
      enabled: true,
      // Public sign-up: start a session immediately so the user lands in
      // /explorer instead of bouncing back to /login. A verification email
      // is still sent (sendOnSignUp below) but it doesn't block access.
      requireEmailVerification: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      sendResetPassword: async ({ user, url }) => {
        const { renderResetPasswordEmail } = await import("./services/email-templates.service");
        const rendered = renderResetPasswordEmail(url);
        await sendAuthEmail({
          to: user.email,
          subject: "Reset your Filestor password",
          html: rendered.html,
          text: rendered.text,
          devLabel: "Password reset",
          url,
        });
      },
    },
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        const email = user.email.trim().toLowerCase();
        if (suppressedVerificationEmails.delete(email)) {
          return;
        }
        await sendAuthEmail({
          to: user.email,
          subject: "Verify your email",
          html: `<p>Click <a href="${url}">here</a> to verify your email.</p>`,
          devLabel: "Verification email",
          url,
        });
      },
      sendOnSignUp: true,
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // Open public registration: any visitor can create a personal account
            // via email/password or Google OAuth from /signup. Better Auth still
            // applies email verification + rate limiting; the setup/invitation
            // setup/invitation allowlist remains for session provisioning but
            // no longer gates user creation in this hook.
            return { data: user };
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            // Look for an existing membership first: the workspace the user
            // joined first, so every sign-in lands in the same one (FIX-39,
            // docs/design/fix-39-no-active-workspace.md).
            let membership = await db
              .select()
              .from(memberTable)
              .where(eq(memberTable.userId, session.userId))
              .orderBy(asc(memberTable.createdAt), asc(memberTable.organizationId))
              .limit(1)
              .then((rows) => rows[0]);

            // No membership yet → if this looks like a public signup (not a
            // setup or invitation-mediated user), auto-provision a personal
            // workspace synchronously here so the new session is committed
            // with activeOrganizationId already set. Running this inside the
            // session-create hook avoids the race that occurred when the work
            // lived in user.create.after (Better Auth doesn't await after
            // hooks before creating the session).
            // Resolve the user row up-front — we need it both for workspace
            // provisioning AND for the app-admin promotion below.
            const userRow = await db
              .select()
              .from(userTable)
              .where(eq(userTable.id, session.userId))
              .limit(1)
              .then((rows) => rows[0]);

            // Promote to platform-level admin if the user's email is in the
            // FILESTOR_APP_ADMINS env list AND the address is verified.
            // Without the emailVerified gate, an attacker who knows the
            // operator's admin email could sign up first (open signups +
            // requireEmailVerification:false), get app_admin instantly, and
            // permanently lock out the legitimate owner due to the unique
            // email constraint. Email-verified users are guaranteed to own
            // the inbox; Google OAuth signins are flagged emailVerified=true
            // by Better Auth automatically.
            if (
              userRow?.email &&
              userRow.emailVerified &&
              appRoleForIdentity(userRow.email, userRow.emailVerified) === "app_admin" &&
              userRow.appRole !== "app_admin"
            ) {
              await db
                .update(userTable)
                .set({ appRole: "app_admin" })
                .where(eq(userTable.id, session.userId));
            }

            if (!membership) {
              const skip = Boolean(userRow?.email && allowedSignUpEmails.has(userRow.email));
              if (userRow && !skip) {
                const workspace = personalWorkspaceIdentity(userRow.name, userRow.email);
                const now = new Date();
                const organizationId = crypto.randomUUID();
                const memberId = crypto.randomUUID();

                // Atomic: avoid an orphan `organization` row if the
                // `member` insert fails (e.g. user row vanishes mid-flight).
                await db.transaction(async (tx) => {
                  await tx.insert(organizationTable).values({
                    id: organizationId,
                    name: workspace.name,
                    slug: workspace.slug,
                    createdAt: now,
                  });
                  await tx.insert(memberTable).values({
                    id: memberId,
                    organizationId,
                    userId: session.userId,
                    role: "owner",
                    createdAt: now,
                  });
                });
                membership = {
                  id: memberId,
                  organizationId,
                  userId: session.userId,
                  role: "owner",
                  createdAt: now,
                };
              }
            }

            return {
              data: {
                ...session,
                activeOrganizationId: membership?.organizationId ?? null,
              },
            };
          },
        },
      },
    },
    session: {
      // Off on purpose: with the cookie cache on, Better Auth trusts the
      // signed `session_data` cookie for its whole maxAge (5 min) without
      // re-reading the session row, so sign-out, "sign out of other
      // devices", member removal, bans and app_role demotion wouldn't take
      // effect until it expired for anyone replaying the old cookies. The
      // cost is one indexed session lookup per request.
      cookieCache: { enabled: false },
    },
    trustedOrigins: getTrustedOrigins(),
    plugins: [
      planCheckedInvitationAcceptance(atomicOrganizationDeletion({
        ac,
        roles: roles,
        creatorRole: "owner",
        invitationExpiresIn: 7 * 24 * 60 * 60,
        allowUserToCreateOrganization: async (context: any) => {
          const userId =
            context?.user?.id ??
            context?.session?.userId ??
            context?.id;

          return canCreateOrganization(userId);
        },
        async sendInvitationEmail({ email, id, role, organization: org, invitation, inviter }) {
          // SEC-02: the invitation ID is readable by organization managers,
          // so the link also carries a separate acceptance secret, minted
          // here (a resend mints a new one and voids the old link) and
          // stored only as a hash. It rides in the URL fragment, which the
          // browser never sends to a server or in a Referer header. If the
          // email can't be sent, the previous link is put back so a failed
          // resend never strands the invitee.
          const issued = await invitationAcceptanceTokens.issue(id);
          try {
            const inviteLink = invitationAcceptUrl(id, issued.token);
            const { renderInvitationEmail } = await import("./services/email-templates.service");
            const inviterName = inviter?.user?.name ?? "";
            const inviterEmail = inviter?.user?.email ?? null;
            const orgName = org?.name ?? "your workspace";
            const expiresAt = invitation?.expiresAt
              ? new Date(invitation.expiresAt).toISOString()
              : null;
            const { html, text } = renderInvitationEmail({
              inviterName,
              inviterEmail,
              organizationName: orgName,
              role,
              acceptUrl: inviteLink,
              expiresAt,
            });
            // Subject names the inviter + workspace so the recipient sees
            // useful context in the inbox preview, not just "You've been
            // invited" (which looks like spam alongside every other SaaS).
            const subjectInviter = inviterName || "A teammate";
            await sendAuthEmail({
              to: email,
              subject: `${subjectInviter} invited you to join ${orgName} on Filestor`,
              html,
              text,
              devLabel: "Invitation email",
              url: inviteLink,
            });
          } catch (err) {
            await issued.revert().catch((revertErr: unknown) => {
              console.error("invitation email: restoring the previous acceptance secret failed", { invitationId: id, revertErr });
            });
            throw err;
          }
        },
      }, deps.sessionOrganizationDeletion), deps.invitationMembership),
      // Better Auth administration with its default roles. Its authority is
      // separate from Filestor's platform app_admin; `appRoleIntegrity`
      // keeps the admin routes from writing or taking over app_admin
      // (its caller check mirrors these defaults — keep them in sync).
      admin(),
      appRoleIntegrity({ protectedFields: protectedUserFields(FILESTOR_USER_FIELDS) }),
      // bearer() plugin removed: the frontend is same-origin (cookies
      // already authenticate), and JS-readable bearer tokens turn any
      // future XSS into instant session theft. Cookie auth + the CORS
      // origin allowlist + SameSite=Lax are sufficient; external API
      // clients are not a supported use case for this deployment.
      username(),
      // TOTP-based 2FA with backup codes. `issuer` is what authenticator
      // apps (Google Authenticator, 1Password, etc.) display as the account
      // label. Verification is required on enable (default) so a fat-
      // fingered secret can't get an account stuck.
      //
      // `allowPasswordless: true` lets users without a credential account
      // (Google OAuth-only sign-ins) enable/disable/manage 2FA without a
      // password — they don't have one. Credential users still need their
      // password; the plugin checks for a `credential` provider row before
      // skipping.
      twoFactor({
        issuer: "Filestor",
        allowPasswordless: true,
        // Backup codes are wrapped in our envelope HERE, not by an
        // `encryptedText` column: redeeming a code is a compare-and-swap
        // (`WHERE backup_codes = <value just read>`), and a column type that
        // re-encrypts the WHERE value with a fresh IV never matches. Layering
        // is unchanged from the old column (envelope around Better Auth's own
        // "encrypted" storage), so existing rows need no migration.
        backupCodeOptions: {
          storeBackupCodes: {
            encrypt: async (json: string) => {
              const wrapped = encryptSecret(await symmetricEncrypt({ key: await authSecretKey(), data: json }));
              if (!wrapped) throw new Error("Encryption failed");
              return wrapped;
            },
            decrypt: async (stored: string) =>
              symmetricDecrypt({ key: await authSecretKey(), data: decryptSecret(stored) ?? stored }),
          },
        },
      }),
      // Mirror the built-in twoFactor sign-in hook for OAuth callbacks
      // and for /sign-in/social (defense in depth for its disabled
      // ID-token branch). Without this, Google sign-ins skip the MFA
      // challenge because Better Auth's matcher only covers
      // /sign-in/{email,username,phone-number}.
      //
      // ORDER MATTERS: must come AFTER `twoFactor()`. Better Auth runs
      // plugin `after` hooks in registration order; the official email
      // hook deletes `ctx.context.newSession` after firing, so registering
      // this plugin earlier would be a no-op on the (admittedly disjoint)
      // /sign-in/* paths and just adds confusion.
      twoFactorOAuthHook({
        getRedirectURL: () => `${appBaseUrl()}/login?mfa=required`,
      }),
      // Subscription gate: refuse signIn / OAuth-callback session
      // creation if the user's org has no live Stripe subscription.
      // No grace period — every unpaid signIn is blocked outright.
      // See the plugin file for the full rationale + multi-org
      // discussion + recovery-flow follow-up.
      //
      // Registration ORDER matters: this is intentionally AFTER
      // `twoFactorOAuthHook`. For an OAuth user with MFA enabled, the
      // 2FA hook deletes the just-created session row AND throws
      // `ctx.redirect(/login?mfa=required)`. Better Auth catches that
      // redirect and continues its after-hooks; the 2FA hook clears
      // `newSession` before cleanup so this gate safely no-ops on the
      // MFA detour. The real session for that
      // user is minted later at /two-factor/verify-*, which this
      // hook's matcher ALSO covers; the subscription check fires
      // there, which is the right time semantically (post-MFA,
      // session about to land in the browser).
      subscriptionRequiredHook(deps.subscriptionGate),
      // J/5: `POST /reset-password-recovery`, the explicit password-reset
      // revoke-all choice. One owner-first transaction consumes the reset
      // link, sets the password (advancing the security epoch) and, when
      // selected, revokes every token the user owns
      // (docs/design/api-token-password-reset-recovery.md).
      passwordResetRecovery(deps.passwordResetRecovery),
    ],
    advanced: {
      database: {
        generateId: () => crypto.randomUUID(),
      },
      // No crossSubDomainCookies: every auth cookie is host-only, so a
      // sibling host under a shared parent domain can't read it (FIX-77,
      // docs/design/fix-77-host-only-auth-cookies.md). On https the names
      // also carry `__Host-` (Codex review on #815): the browser accepts a
      // `__Host-` cookie only when it is Secure, Path=/ and has no Domain,
      // so a sibling can't plant one either, while a same-named cookie it
      // sets for the parent domain would be indistinguishable in the request.
      // Better Auth can only prepend `__Secure-`, so the prefix rides in
      // cookiePrefix and Secure in the default attributes.
      ...(authBaseUrl().startsWith("https://")
        ? { useSecureCookies: false, cookiePrefix: HOST_ONLY_AUTH_COOKIE_PREFIX, defaultCookieAttributes: { secure: true } }
        : {}),
    },
    user: {
      deleteUser: {
        enabled: false,
      },
      additionalFields: FILESTOR_USER_FIELDS,
    },
  }, deps.apiTokenIssuance));
  authContext = auth.$context;
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
