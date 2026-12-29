import type { PreparedSession } from "./session-provisioning.service";
import type { GoogleIdentity } from "./google-oauth.service";
import type { PaidSignupBillingAssociation } from "./billing-ports";
import { hashPassword } from "better-auth/crypto";
import type { Auth } from "../auth";
import { signInBlockedByBilling } from "../auth/plugins/subscription-required-hook";
import type { Plan } from "./organization-plan.service";
import { AttachCheckoutError, attachSignupCheckoutToOrg, createSignupCheckoutSessionAnonymous, getStripeClient, isStripeEnabled } from "./stripe.service";
import { appRoleForIdentity, personalWorkspaceIdentity } from "./account-provisioning-policy.service";
import { randomToken, sha256Hex as hash } from "../utils/crypto";
import { normalizeEmail } from "../utils/identity";
import {
  isActiveBan,
  sessionInsertValues,
} from "./session-provisioning.service";
import type { SignupDeps, SignupIntentRow } from "./signup-ports";
import { claimSignupToken } from "./signup-verification.service";

/** The subset of SignupDeps this module touches — `SignupDeps` itself
 *  satisfies it structurally, so the composition root passes the full
 *  bundle while tests can fake only what each function reads. */
export type SignupIntentDeps = Pick<
  SignupDeps,
  "signup" | "authRead" | "provisioning" | "provisionTx" | "orgs" | "sessionDelivery"
>;

const INTENT_TTL_MS = 24 * 60 * 60 * 1000;

/** Global daily cap on new signup_intent rows. Closes the unbounded
 *  victim-email Stripe-customer pollution vector (audit finding 2.5):
 *  even with the per-IP rate limit defeated via X-Forwarded-For spoof,
 *  an attacker can't create more than this many intents per day
 *  across the whole instance. Override via env for ops tuning.
 *
 *  Returns null when the env is set to an explicit "off" sentinel
 *  ("0" or "off"), which skips the check entirely — useful for
 *  self-hosted deploys that don't want this rate gate. */
function getSignupIntentDailyLimit(): number | null {
  const raw = process.env.SIGNUP_INTENT_DAILY_LIMIT;
  if (raw === "0" || raw === "off") return null;
  const parsed = raw ? Number(raw) : Number.NaN;
  if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  return 500;
}

/** UTC YYYY-MM-DD for the daily-quota bucket key. */
function todayUtc(): string {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

/** Atomically increment today's signup-intent counter. Throws when the
 *  cap is exceeded. Uses INSERT ... ON CONFLICT DO UPDATE RETURNING so
 *  the check + increment is one SQL statement — no read/write race
 *  even under heavy concurrency.
 *
 *  Caller pattern: call this FIRST, then insert the signup_intent row.
 *  If the row insert fails downstream, the daily counter is one too
 *  high — accepted leak: a stuck row gets at most ~1k bumps a day on
 *  pathological retry, well under typical signup volume even at the
 *  500 default. */
async function consumeSignupIntentQuota(deps: SignupIntentDeps): Promise<void> {
  const limit = getSignupIntentDailyLimit();
  if (limit === null) return;
  const after = await deps.signup.consumeDailyQuota(todayUtc());
  if (after > limit) {
    throw new SignupIntentError(
      "Daily signup limit reached. Please try again tomorrow.",
      429,
    );
  }
}

/** Body of the 503 a paid-signup completion answers when Stripe is not
 *  enabled — the same text the other billing routes use. */
const STRIPE_DISABLED_MESSAGE = "Stripe is not configured on this server";

export class SignupIntentError extends Error {
  constructor(message: string, public statusCode: number = 400) {
    super(message);
    this.name = "SignupIntentError";
  }
}

/** The signup would duplicate an existing account (same email or same
 *  Google identity). A 409 `SignupIntentError` like before, so every JSON
 *  route maps it unchanged; the Google signup callback alone tells it apart
 *  to redirect with its own fixed code, `google-account-exists`, so the
 *  page can point the user to sign-in (MED-675,
 *  docs/design/signup-google-error-messages.md). */
export class SignupAccountExistsError extends SignupIntentError {
  constructor(message: string) {
    super(message, 409);
  }
}

async function assertNoExistingUser(deps: SignupIntentDeps, email: string): Promise<void> {
  const existing = await findUserByEmail(deps, email);
  if (existing) {
    throw new SignupAccountExistsError("An account with this email already exists. Please log in instead.");
  }
}

async function findUserByEmail(
  deps: SignupIntentDeps,
  email: string,
): Promise<{ id: string; email: string } | null> {
  return deps.authRead.findUserByEmail(normalizeEmail(email));
}

async function assertNoExistingGoogleAccount(deps: SignupIntentDeps, googleSub: string): Promise<void> {
  const existing = await deps.authRead.accountExistsByProvider("google", googleSub);
  if (existing) {
    throw new SignupAccountExistsError("An account with this Google identity already exists. Please log in instead.");
  }
}

/** Claim verification once, create the intent, then schedule best-effort cleanup. */
export async function prepareEmailSignupIntent(
  deps: SignupIntentDeps,
  params: { email: string; name: string; password: string; signupToken: string },
): Promise<{ intentToken: string }> {
  if (!await claimSignupToken(deps, params.email, params.signupToken)) {
    throw new SignupIntentError("Verification expired. Please restart signup from step 1.", 403);
  }
  const result = await createEmailSignupIntent(deps, params);
  void purgeExpiredSignupIntents(deps).catch((err) => {
    console.error("purgeExpiredSignupIntents failed", { err });
  });
  return result;
}

export async function createEmailSignupIntent(
  deps: SignupIntentDeps,
  params: {
    email: string;
    name: string;
    password: string;
  },
): Promise<{ intentToken: string }> {
  const email = normalizeEmail(params.email);
  await assertNoExistingUser(deps, email);
  // Daily quota check BEFORE inserting the intent row. Caps the
  // unbounded attacker-typed-email pollution vector even when per-IP
  // rate limits are defeated via X-Forwarded-For spoofing.
  await consumeSignupIntentQuota(deps);

  // Hash the password BEFORE writing anything. Even a DB-read attacker
  // sees only the scrypt hash — same protection as a real
  // `account.password` row. (Audit finding 2.2.)
  const passwordHash = await hashPassword(params.password);

  const token = randomToken();
  const now = new Date();
  const name = params.name.trim() || email.split("@")[0];
  await deps.signup.insertIntent({
    id: crypto.randomUUID(),
    tokenHash: hash(token),
    provider: "email",
    email,
    name,
    passwordHash,
    status: "pending",
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + INTENT_TTL_MS),
  });

  return { intentToken: token };
}

/** Verified identity to the appropriate signup path; transport maps the result. */
export async function prepareGoogleSignup(deps: SignupIntentDeps, googleIdentity: GoogleIdentity) {
  const identity = { ...googleIdentity, name: googleIdentity.name ?? googleIdentity.email.split("@")[0] };
  if (!isStripeEnabled()) {
    return { kind: "provisioned" as const, ...await createFreeGoogleSignupSession(deps, identity) };
  }
  return { kind: "checkout" as const, ...await createGoogleSignupIntent(deps, identity) };
}

export async function createGoogleSignupIntent(
  deps: SignupIntentDeps,
  params: {
    email: string;
    name: string;
    googleSub: string;
    image?: string | null;
  },
): Promise<{ intentToken: string }> {
  const email = normalizeEmail(params.email);
  await assertNoExistingUser(deps, email);
  await assertNoExistingGoogleAccount(deps, params.googleSub);
  await consumeSignupIntentQuota(deps);

  const token = randomToken();
  const now = new Date();
  await deps.signup.insertIntent({
    id: crypto.randomUUID(),
    tokenHash: hash(token),
    provider: "google",
    email,
    name: params.name.trim() || email.split("@")[0],
    googleSub: params.googleSub,
    image: params.image ?? null,
    status: "pending",
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + INTENT_TTL_MS),
  });
  return { intentToken: token };
}

export async function createFreeGoogleSignupSession(
  deps: SignupIntentDeps,
  params: {
    email: string;
    name: string;
    googleSub: string;
    image?: string | null;
  },
): Promise<{
  session: PreparedSession | null;
  userId: string;
  organizationId: string;
}> {
  const email = normalizeEmail(params.email);
  await assertNoExistingUser(deps, email);
  await assertNoExistingGoogleAccount(deps, params.googleSub);
  // Even the no-Stripe free-signup path consumes the daily quota so
  // self-hosted deploys still get DOS-resistance on Google OAuth
  // signups. Operators can set SIGNUP_INTENT_DAILY_LIMIT=off to
  // disable for trusted environments.
  await consumeSignupIntentQuota(deps);

  const created = await createManualGoogleAccountAndSession(deps, {
    email,
    name: params.name.trim() || email.split("@")[0],
    googleSub: params.googleSub,
    image: params.image ?? null,
  }, "free");

  return {
    session: created.session,
    userId: created.userId,
    organizationId: created.organizationId,
  };
}

// The three intent-row accessors below take only `signup` — the anonymous
// checkout route (stripe-checkout.routes.ts) holds nothing wider.
export async function getSignupIntentByToken(
  deps: Pick<SignupIntentDeps, "signup">,
  token: string,
): Promise<SignupIntentRow> {
  const row = await deps.signup.findIntentByTokenHash(hash(token));
  if (!row || row.expiresAt.getTime() < Date.now()) {
    throw new SignupIntentError("Signup session expired. Please start over.", 410);
  }
  return row;
}

export async function getSignupIntentReadyForCheckout(
  deps: Pick<SignupIntentDeps, "signup">,
  token: string,
): Promise<SignupIntentRow> {
  const row = await getSignupIntentByToken(deps, token);
  if (row.status === "completed" || row.accountCreatedUserId || row.accountCreatedOrganizationId) {
    throw new SignupIntentError("Signup has already been completed. Please log in instead.", 409);
  }
  return row;
}

export async function updateSignupIntentCheckout(
  deps: Pick<SignupIntentDeps, "signup">,
  params: {
    intentToken: string;
    plan: Plan;
    sessionId: string;
  },
): Promise<void> {
  const row = await getSignupIntentReadyForCheckout(deps, params.intentToken);
  await deps.signup.updateIntent(row.id, {
    plan: params.plan,
    stripeCheckoutSessionId: params.sessionId,
    updatedAt: new Date(),
  });
}

/** Strip codepoints that would otherwise let a typed name display
 *  differently than it appears in Stripe's customer-visible emails /
 *  invoice PDFs. Filters two classes:
 *
 *  1. ASCII C0/C1 control characters (\x00-\x1F, \x7F-\x9F) — never
 *     valid in a human name; render unpredictably in PDFs.
 *  2. Unicode bidi / format codepoints that change visible order or
 *     hide chunks of text from sighted readers. We use \u-escape
 *     syntax in the regex on purpose: the prior version embedded the
 *     literal codepoints in the source, which renders as invisible
 *     whitespace in most editors — anyone editing the file could
 *     accidentally delete characters from the deletion class and
 *     silently weaken the filter.
 *
 *  Stripe accepts arbitrary strings in `customer.name`; this sanitizer
 *  is applied by the signup checkout use case to the stored identity. */
export function sanitizeStripeName(name: string): string {
  return name
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F-\x9F]/g, "")
    .replace(SPOOF_CODEPOINT_PATTERN, "")
    .trim();
}

/** Bidi / format codepoints stripped from user-visible names. Spelled
 *  with `\u`-escape syntax (NOT literal codepoints) so the source
 *  file stays grep-friendly and an editor pass can't silently delete
 *  invisible characters from the deletion class. Coverage matches the
 *  OWASP "homoglyph + bidi" guidance for input that flows into
 *  customer-visible documents:
 *
 *   \u00AD soft hyphen | \u061C Arabic letter mark
 *   \u180E Mongolian vowel separator
 *   \u200B-\u200F zero-width + LRM/RLM
 *   \u2028-\u2029 line / paragraph separator
 *   \u202A-\u202E LRE/RLE/PDF/LRO/RLO (the canonical name-spoof set)
 *   \u2066-\u2069 LRI/RLI/FSI/PDI (bidi isolates)
 *   \uFEFF zero-width no-break space / BOM */
const SPOOF_CODEPOINT_PATTERN =
  /[\u00AD\u061C\u180E\u200B-\u200F\u2028-\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/** Anonymous checkout is one use case: identity proof precedes the provider,
 * and the returned checkout is recorded only while the intent remains usable. */
export async function startSignupCheckout(
  deps: Pick<SignupIntentDeps, "signup">,
  input: { intentToken: string; plan: Plan; returnUrl: string },
): Promise<{ clientSecret: string; sessionId: string }> {
  const intent = await getSignupIntentReadyForCheckout(deps, input.intentToken);
  const result = await createSignupCheckoutSessionAnonymous({
    signupIntentId: intent.id,
    email: intent.email,
    name: sanitizeStripeName(intent.name),
    plan: input.plan,
    returnUrl: input.returnUrl,
  });
  await updateSignupIntentCheckout(deps, {
    intentToken: input.intentToken, plan: input.plan, sessionId: result.sessionId,
  });
  return result;
}

export async function purgeExpiredSignupIntents(deps: SignupIntentDeps): Promise<void> {
  await deps.signup.purgeExpiredIntents(new Date());
}

type CreatedAccountSession = {
  userId: string;
  organizationId: string;
  /** Null when no session was minted: the free/paid caller asked for none
   *  (webhook), or the paid intent's one-shot session claim was lost. */
  session: PreparedSession | null;
};

/** Which session, if any, `createAccountAndSession` mints alongside the
 *  account. `free`: the anonymous free-signup path (no intent, always one
 *  session). `{ intentId }`: paid completion — a session only if this call
 *  wins the intent's one-shot claim, inside the same transaction.
 *  `none`: the trusted webhook, which never hands out a cookie. */
type SessionGrant = "free" | "none" | { intentId: string };

async function createManualGoogleAccountAndSession(
  deps: SignupIntentDeps,
  intent: {
    email: string;
    name: string;
    googleSub: string | null;
    image: string | null;
  },
  grant: SessionGrant,
  paidAssociation?: PaidSignupBillingAssociation,
): Promise<CreatedAccountSession> {
  if (!intent.googleSub) {
    throw new SignupIntentError("Google signup is missing its identity proof", 400);
  }

  return createAccountAndSession(deps, {
    email: intent.email,
    name: intent.name,
    image: intent.image,
    account: {
      accountId: intent.googleSub!,
      providerId: "google",
    },
  }, grant, paidAssociation);
}

/** Email-credential analogue of `createManualGoogleAccountAndSession`.
 *
 *  Writes user + account (providerId="credential", password=
 *  intent.passwordHash) + organization + member + session in a single
 *  transaction. Skips Better Auth's `signUpEmail` because that API
 *  accepts only cleartext — we have the hash from intent creation.
 *
 *  Stays in sync with auth.ts's `databaseHooks.session.create.before`
 *  hook (workspace auto-provisioning + app-admin promotion); the hook
 *  only fires for Better-Auth-managed session inserts, so the
 *  equivalent logic is inlined here.
 */
async function createManualEmailAccountAndSession(
  deps: SignupIntentDeps,
  intent: {
    email: string;
    name: string;
    passwordHash: string | null;
  },
  grant: SessionGrant,
  paidAssociation?: PaidSignupBillingAssociation,
): Promise<CreatedAccountSession> {
  if (!intent.passwordHash) {
    throw new SignupIntentError("Signup session is missing password details", 400);
  }

  return createAccountAndSession(deps, {
    email: intent.email,
    name: intent.name,
    image: null,
    account: {
      providerId: "credential",
      password: intent.passwordHash,
    },
  }, grant, paidAssociation);
}

async function createAccountAndSession(
  deps: SignupIntentDeps,
  params: {
    email: string;
    name: string;
    image: string | null;
    account:
      | { providerId: "google"; accountId: string }
      | { providerId: "credential"; password: string };
  },
  grant: SessionGrant,
  paidAssociation?: PaidSignupBillingAssociation,
): Promise<CreatedAccountSession> {
  const now = new Date();
  const userId = crypto.randomUUID();
  const organizationId = crypto.randomUUID();
  const token = randomToken();
  const workspace = personalWorkspaceIdentity(params.name, params.email);

  const minted = await deps.provisionTx.run(async ({ provisioning, orgs, signup }) => {
    // Claim first: a concurrent completion of the same intent blocks on
    // this row lock until we commit (then sees the claim taken) or roll
    // back (then wins it). A failed provisioning rolls the claim back too.
    const mintSession = grant === "free"
      ? true
      : grant === "none"
        ? false
        : await signup.claimIntentSession(grant.intentId, now);
    await provisioning.insertUser({
      id: userId,
      name: params.name,
      email: params.email,
      emailVerified: true,
      image: params.image,
      appRole: appRoleForIdentity(params.email, true),
      createdAt: now,
      updatedAt: now,
    });
    await provisioning.insertAccount({
      id: crypto.randomUUID(),
      accountId: params.account.providerId === "google" ? params.account.accountId : userId,
      providerId: params.account.providerId,
      userId,
      ...(params.account.providerId === "credential" ? { password: params.account.password } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await orgs.insertOrganization({
      id: organizationId,
      name: workspace.name,
      slug: workspace.slug,
      createdAt: now,
    });
    if (paidAssociation) await orgs.recordPaidSignupAssociation(organizationId, paidAssociation);
    await orgs.insertMember({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role: "owner",
      createdAt: now,
    });
    if (mintSession) {
      await provisioning.insertSession(sessionInsertValues({ token, userId, organizationId, now }));
    }
    return mintSession;
  });

  return { userId, organizationId, session: minted ? await deps.sessionDelivery.prepare(token) : null };
}

/** Insert a session for an existing account only if this call wins the
 *  intent's one-shot claim — claim + insert in one transaction, so a
 *  failed insert releases the claim. Null when the claim was already
 *  spent: the completion capability has issued its one cookie. */
async function claimSessionForUser(
  deps: SignupIntentDeps,
  params: {
    intentId: string;
    userId: string;
    organizationId: string;
  },
): Promise<PreparedSession | null> {
  const now = new Date();
  const token = randomToken();
  const minted = await deps.provisionTx.run(async ({ provisioning, signup }) => {
    if (!(await signup.claimIntentSession(params.intentId, now))) return false;
    await provisioning.insertSession(sessionInsertValues({
      token,
      userId: params.userId,
      organizationId: params.organizationId,
      now,
    }));
    return true;
  });
  return minted ? deps.sessionDelivery.prepare(token) : null;
}

type CompletionSession = {
  session: PreparedSession | null;
  /** True when the account exists but no session was minted — the
   *  caller must send the user through the normal login flow. */
  requiresLogin: boolean;
};

/**
 * Session for an account that existed BEFORE this completion call: the
 * completed-intent replay, the retry that finds the account already
 * created, and the email branch's concurrent-create recovery. Presenting
 * the intent token + checkout id (valid for the intent's whole TTL) is
 * the only credential here, and the `session` row is inserted by hand, so
 * none of Better Auth's hooks run — not the admin plugin's ban refusal,
 * not the twoFactor challenge, not `subscription-required-hook`. Each is
 * re-checked here, mirroring `createInvitationGoogleSession`; otherwise
 * the replay would be a single-factor login that skips all three.
 *
 * On top of the guards, the intent's completion capability mints at most
 * ONE cookie over its lifetime (SEC-04,
 * docs/design/security-signup-completion-single-session.md): the session
 * insert is gated on the intent's one-shot `session_issued_at` claim. Once
 * spent — by the fresh-account path or an earlier replay — a replay gets
 * `requiresLogin`, so a stolen intent token + checkout id can't log anyone
 * back in after they changed their password or revoked their sessions.
 * A tripped guard does not spend the claim.
 *
 * A tripped guard mints nothing and reports `requiresLogin`: the signup
 * itself is already done (payment is not lost), and the wizard sends the
 * user to /login, where the normal hooks challenge MFA or refuse with
 * their own messages. Which guard tripped is deliberately not surfaced —
 * this endpoint is anonymous. The billing lookup fails CLOSED on a DB
 * error, like the hook's 503.
 *
 * The fresh-account path (user created in this very call) skips this:
 * the user row is seconds old, so it can't carry a ban or an enrolled
 * second factor, and it's the checkout being completed that pays for the
 * org — running the billing gate there, before the attach, would refuse
 * the happy path.
 */
async function sessionForExistingAccount(
  deps: SignupIntentDeps,
  params: {
    intentId: string;
    userId: string;
    organizationId: string;
    trustedWebhook?: boolean;
  },
): Promise<CompletionSession> {
  // The webhook completes the intent but never hands out a cookie.
  if (params.trustedWebhook) return { session: null, requiresLogin: false };
  const loginRequired: CompletionSession = { session: null, requiresLogin: true };

  const user = await deps.authRead.findUserById(params.userId);
  if (!user || isActiveBan(user) || user.twoFactorEnabled) return loginRequired;

  let billingBlocked: boolean;
  try {
    billingBlocked = await signInBlockedByBilling(params.userId, undefined, deps.orgs);
  } catch (err) {
    console.error("signup completion: billing check failed", { userId: params.userId, err });
    return loginRequired;
  }
  if (billingBlocked) return loginRequired;

  const session = await claimSessionForUser(deps, {
    intentId: params.intentId,
    userId: params.userId,
    organizationId: params.organizationId,
  });
  return session ? { session, requiresLogin: false } : loginRequired;
}

async function findCreatedOrganization(deps: SignupIntentDeps, userId: string): Promise<string> {
  const memberships = await deps.orgs.listMemberships(userId);
  const organizationId = memberships[0]?.organizationId;
  if (!organizationId) {
    throw new SignupIntentError("Account was created without a workspace", 500);
  }
  return organizationId;
}

async function findExistingSignupAccount(
  deps: SignupIntentDeps,
  email: string,
): Promise<{
  userId: string;
  organizationId: string;
}> {
  const existing = await findUserByEmail(deps, email);
  if (!existing) {
    throw new SignupIntentError("An account with this email already exists. Please log in instead.", 409);
  }
  // Defense-in-depth: an existing `user` row WITHOUT a paired `account`
  // row (provider="credential" for the email branch, "google" for the
  // OAuth branch) means a previous attempt half-applied — created the
  // user but never the credential. Recovering with a session would mint
  // a usable login for a user who has no way to authenticate.
  // Treat this as still-incomplete and let the caller fall through to
  // creation. (PR review #64 follow-up.)
  const accountId = await deps.authRead.findAccountIdByUserId(existing.id);
  if (!accountId) {
    throw new SignupIntentError(
      "Found a partial signup for this email. Please contact support if you've already paid.",
      500,
    );
  }
  return {
    userId: existing.id,
    organizationId: await findCreatedOrganization(deps, existing.id),
  };
}

function assertCheckoutMatchesIntent(
  checkout: { metadata?: Record<string, string | null> | null },
  intent: SignupIntentRow,
): void {
  if (checkout.metadata?.signupIntentId !== intent.id) {
    throw new SignupIntentError("Checkout session does not match this signup session", 403);
  }
  const signupEmail = checkout.metadata?.signupEmail;
  if (signupEmail && normalizeEmail(signupEmail) !== intent.email) {
    throw new SignupIntentError("Checkout session does not match this signup session", 403);
  }
}

type SignupCompletionResult = CompletionSession & {
  userId: string;
  organizationId: string;
  email: string;
  name: string;
  plan: Plan | null;
};

function signupCompletionResult(
  intent: SignupIntentRow,
  userId: string,
  organizationId: string,
  session: CompletionSession,
): SignupCompletionResult {
  return {
    ...session,
    userId,
    organizationId,
    email: intent.email,
    name: intent.name,
    plan: intent.plan === "individual" || intent.plan === "team" ? intent.plan : null,
  };
}

export async function completePaidSignupIntent(
  deps: SignupIntentDeps,
  params: {
    auth: Auth;
    sessionId: string;
    intentToken?: string;
    trustedWebhook?: boolean;
  },
): Promise<SignupCompletionResult> {
  // Same predicate and answer as every other billing route. Decided here,
  // before any Stripe call, so a server without Stripe never reaches
  // `getStripeClient()` and its configuration error
  // (docs/design/security-signup-completion-errors.md).
  if (!isStripeEnabled()) {
    throw new SignupIntentError(STRIPE_DISABLED_MESSAGE, 503);
  }
  const stripe = getStripeClient();
  const checkout = await stripe.checkout.sessions.retrieve(params.sessionId, {
    expand: ["subscription", "customer"],
  });
  const intentId = checkout.metadata?.signupIntentId;
  if (!intentId) {
    throw new SignupIntentError("Checkout session is missing signup intent metadata", 400);
  }
  if (checkout.status !== "complete") {
    throw new SignupIntentError("Payment not yet complete", 409);
  }
  if (checkout.payment_status !== "paid" && checkout.payment_status !== "no_payment_required") {
    throw new SignupIntentError("Payment not confirmed", 409);
  }

  const intent = params.intentToken
    ? await getSignupIntentByToken(deps, params.intentToken).then((row) => row.id === intentId ? row : undefined)
    : params.trustedWebhook
      ? await deps.signup.findIntentById(intentId)
      : undefined;
  if (!intent) {
    throw new SignupIntentError("Signup session not found. Please contact support if your card was charged.", 404);
  }
  assertCheckoutMatchesIntent(checkout, intent);
  if (intent.status === "completed") {
    if (intent.accountCreatedUserId && intent.accountCreatedOrganizationId) {
      return signupCompletionResult(
        intent,
        intent.accountCreatedUserId,
        intent.accountCreatedOrganizationId,
        await sessionForExistingAccount(deps, {
          intentId: intent.id,
          userId: intent.accountCreatedUserId,
          organizationId: intent.accountCreatedOrganizationId,
          trustedWebhook: params.trustedWebhook,
        }),
      );
    }
    throw new SignupIntentError("Signup has already been completed. Please log in instead.", 409);
  }

  const customerId = typeof checkout.customer === "string" ? checkout.customer : checkout.customer?.id ?? null;
  const subscriptionId = typeof checkout.subscription === "string" ? checkout.subscription : checkout.subscription?.id ?? null;
  if (!customerId || !subscriptionId) throw new SignupIntentError("Paid checkout is missing its billing association", 409);
  const paidAssociation = { customerId, subscriptionId };

  if (intent.accountCreatedUserId && intent.accountCreatedOrganizationId) {
    if (intent.status !== "completed") {
      try {
        await attachSignupCheckoutToOrg(deps, {
          organizationId: intent.accountCreatedOrganizationId,
          ownerEmail: intent.email,
          sessionId: params.sessionId,
        });
      } catch (err) {
        if (err instanceof AttachCheckoutError) {
          throw new SignupIntentError(err.message, err.statusCode);
        }
        throw err;
      }
      await deps.signup.updateIntent(intent.id, {
        status: "completed",
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        passwordHash: null,
        updatedAt: new Date(),
      });
    }
    return signupCompletionResult(
      intent,
      intent.accountCreatedUserId,
      intent.accountCreatedOrganizationId,
      await sessionForExistingAccount(deps, {
        intentId: intent.id,
        userId: intent.accountCreatedUserId,
        organizationId: intent.accountCreatedOrganizationId,
        trustedWebhook: params.trustedWebhook,
      }),
    );
  }

  let userId: string;
  let organizationId: string;
  let session: PreparedSession | null = null;
  // Paid completion claims the intent's one session; the webhook mints none.
  const grant: SessionGrant = params.trustedWebhook ? "none" : { intentId: intent.id };
  // Set when the email branch recovers an account that already existed —
  // its session is minted after the attach below, through the guards.
  let recoveredExistingAccount = false;

  if (intent.provider === "email") {
    // We hashed the password at intent creation (P2b), so cleartext
    // never lived in the DB. `signUpEmail` can't accept a pre-hashed
    // password, so we write user + account + workspace + session
    // directly — same shape as the Google path.
    try {
      const created = await createManualEmailAccountAndSession(deps, intent, grant, paidAssociation);
      userId = created.userId;
      organizationId = created.organizationId;
      session = created.session;
    } catch (err) {
      // Idempotency: if a concurrent retry already created the user
      // (e.g. payment webhook + browser race), recover by mounting a
      // fresh session for that user — once the checkout is attached, via
      // `sessionForExistingAccount` (the account predates this call).
      if (await findUserByEmail(deps, intent.email)) {
        const recovered = await findExistingSignupAccount(deps, intent.email);
        userId = recovered.userId;
        organizationId = recovered.organizationId;
        recoveredExistingAccount = true;
      } else {
        // An unexpected failure (database, driver) stays what it is: the
        // caller maps it to a fixed 500 and logs it, and the webhook path
        // rolls its event lease back so Stripe retries. Wrapping it as a
        // 400 SignupIntentError would echo internal text to an anonymous
        // caller (docs/design/security-signup-completion-errors.md).
        throw err;
      }
    }
  } else if (intent.provider === "google") {
    await assertNoExistingUser(deps, intent.email);
    await assertNoExistingGoogleAccount(deps, intent.googleSub ?? "");
    const created = await createManualGoogleAccountAndSession(deps, intent, grant, paidAssociation);
    userId = created.userId;
    organizationId = created.organizationId;
    session = created.session;
  } else {
    throw new SignupIntentError("Unsupported signup provider", 400);
  }

  await deps.signup.updateIntent(intent.id, {
    accountCreatedUserId: userId,
    accountCreatedOrganizationId: organizationId,
    updatedAt: new Date(),
  });

  try {
    await attachSignupCheckoutToOrg(deps, {
      organizationId,
      ownerEmail: intent.email,
      sessionId: params.sessionId,
    });
  } catch (err) {
    if (err instanceof AttachCheckoutError) {
      throw new SignupIntentError(err.message, err.statusCode);
    }
    throw err;
  }

  await deps.signup.updateIntent(intent.id, {
    status: "completed",
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    // Clear the stored hash post-completion; it has now been
    // promoted to account.password and the row keeps no copy.
    passwordHash: null,
    accountCreatedUserId: userId,
    accountCreatedOrganizationId: organizationId,
    updatedAt: new Date(),
  });
  await deps.signup.deletePendingUser(intent.email).catch(() => {});

  return signupCompletionResult(
    intent,
    userId,
    organizationId,
    recoveredExistingAccount
      ? await sessionForExistingAccount(deps, {
          intentId: intent.id,
          userId,
          organizationId,
          trustedWebhook: params.trustedWebhook,
        })
      : { session, requiresLogin: session === null && !params.trustedWebhook },
  );
}
