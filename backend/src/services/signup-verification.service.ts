import { randomBytes } from "crypto";
import { sendEmail as defaultSendEmail, EmailDispatcherUnconfiguredError, type OutboundEmail } from "./email-dispatcher.service";
import { renderExistingAccountEmail, renderVerificationCodeEmail } from "./email-templates.service";
import { randomToken, sha256Hex as sha256 } from "../utils/crypto";
import { normalizeEmail as normalize } from "../utils/identity";
import { publicAppBaseUrl } from "../utils/public-url";
import type { SignupDeps } from "./signup-ports";

// Test hook: replace the email sender (mock the Cloudflare Worker call).
// Pass `null` to restore the default production sender.
let sender: (msg: OutboundEmail) => Promise<void> = defaultSendEmail;
export function _setEmailSenderForTests(fn: ((msg: OutboundEmail) => Promise<void>) | null): void {
  sender = fn ?? defaultSendEmail;
}

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/** Per-destination email send budget. Caps verification-email sends per
 *  address per rolling window — closes the inbox-bombing vector
 *  flagged by the security audit (finding 2.1).
 *
 *  Defaults: 2 sends per 15 min. Override via env for tests or for
 *  operators who want a different cap. Per-destination is INDEPENDENT
 *  of per-IP rate limiting (which lives in security.ts); spoofing
 *  X-Forwarded-For defeats per-IP but NOT this check.
 *
 *  Read on every call (NOT at module load) so tests can override per
 *  test-case via process.env mutation. The functions are tiny, so the
 *  per-call cost is negligible compared to the surrounding DB work.
 */
function getSendWindowMs(): number {
  const raw = process.env.SIGNUP_SEND_WINDOW_MS;
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15 * 60 * 1000;
}
function getSendWindowMax(): number {
  const raw = process.env.SIGNUP_SEND_WINDOW_MAX;
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 2;
}
/** 30 minutes — must outlive the user's plan pick AND the entire
 *  Stripe payment flow (including bank 3DS redirect round-trips). The
 *  prior 10-minute TTL was too tight under the new deferred-account
 *  architecture: the signup token is now checked twice — once at
 *  `/api/stripe/checkout-session-signup` (start of payment) and once
 *  at `/api/auth/sign-up/email` (after `checkout.confirm()` succeeds,
 *  to actually mint the account). If the user spent >10 min between
 *  the two checks, signUp would fail AFTER Stripe charged the card,
 *  stranding them. 30 min comfortably covers a slow user + 3DS bank
 *  redirect. */
const TOKEN_TTL_MS = 30 * 60 * 1000;
const PENDING_TTL_MS = 60 * 60 * 1000; // 1 hour — covers the full wizard
const MAX_ATTEMPTS = 5;

/** Bumped each time a "send" or "verify" runs so the routes never wait
 *  forever on a slow Worker. */
const SEND_TIMEOUT_MS = 10_000;
/** The fixed 503 body for a failed dispatch. Never append the provider's
 *  error text: the send-verification caller is anonymous. */
const SEND_FAILED_MESSAGE = "Couldn't send the verification email. Try again in a few minutes.";

export class VerificationError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "VerificationError";
  }
}

/** The subset of SignupDeps this module touches — `SignupDeps` itself
 *  satisfies it structurally, so the composition root passes the full
 *  bundle while tests can fake only what each function reads. */
export type SignupVerificationDeps = Pick<SignupDeps, "signup" | "authRead">;

// Code alphabet: digits 2–9 + uppercase A–Z excluding I, O, L, S, B, Z to
// avoid visual confusion (1/I/L, 0/O, 5/S, 8/B, 2/Z). 26 chars × 8 positions
// ≈ 2 * 10^11 combinations — enough that brute-force is bounded by the
// 5-attempt + 10-minute window long before entropy matters.
const CODE_ALPHABET = "23456789ACDEFGHJKMNPQRTUVWXY";
const CODE_LENGTH = 8;

/** Eight-character alphanumeric code drawn uniformly from CODE_ALPHABET. */
function generateCode(): string {
  // Rejection-sample to keep the distribution uniform over the alphabet.
  // 256 / 28 has a non-zero remainder, so naive `byte % 28` would skew the
  // first few letters slightly. randomBytes oversampling + filtering is
  // simpler than mapping arithmetic.
  const out: string[] = [];
  while (out.length < CODE_LENGTH) {
    const buf = randomBytes(CODE_LENGTH * 2);
    for (let i = 0; i < buf.length && out.length < CODE_LENGTH; i++) {
      const b = buf[i];
      const limit = Math.floor(256 / CODE_ALPHABET.length) * CODE_ALPHABET.length;
      if (b < limit) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
    }
  }
  return out.join("");
}

/** Issue (or refresh) a verification code for `email` and dispatch it.
 *
 *  Behavior:
 *  - The anonymous response never depends on whether the address is
 *    registered (SEC-12, docs/design/security-signup-verification-enumeration.md):
 *    every address takes the same budget claim, verification row and single
 *    email. For an address that already belongs to a `user` row, the stored
 *    code is random and NEVER sent — the email is an "you already have an
 *    account" notice instead — so verify-code answers exactly as it would
 *    for a wrong code, and no signup token can ever be minted for it.
 *  - The `pending_user` row is upserted with the supplied name so step 3's
 *    cleanup can find it. Prior verification rows for the same email are
 *    deleted (resend invalidates earlier codes).
 *  - A new code is generated, hashed, and stored with a 10-minute expiry,
 *    then emailed via the Cloudflare Worker. Failure to dispatch deletes
 *    the row so the user can retry cleanly.
 */
/** Send workflow: maintenance follows successful delivery and never fails it. */
export async function sendSignupVerification(deps: SignupVerificationDeps, email: string, name: string): Promise<void> {
  await sendVerification(deps, email, name);
  void purgeExpired(deps).catch((err) => {
    console.error("purgeExpired signup tokens failed", { err });
  });
}

export async function sendVerification(
  deps: SignupVerificationDeps,
  email: string,
  name: string,
): Promise<void> {
  const normalized = normalize(email);
  const trimmedName = name.trim() || normalized.split("@")[0];

  // Registered addresses are NOT rejected here (that 409 was an anonymous
  // account-enumeration oracle). They go down the identical path below and
  // only the email content differs. `pending_user` is deliberately not
  // consulted — abandoned wizards must never block retries.
  const registered = (await deps.authRead.findUserByEmail(normalized)) !== null;

  // Per-destination email send budget (audit finding 2.1). Atomic
  // upsert with a `setWhere` guard so concurrent send attempts can't
  // race past the cap. The CASE expressions on `send_count` and
  // `window_started_at` handle the window-roll case (older than
  // cutoff → reset to 1) and the same-window case (increment).
  // The `setWhere` clause is the load-bearing safety net: a
  // same-window UPDATE only runs when count < max OR the window has
  // already rolled, so two concurrent transactions racing to
  // increment from N→N+1 will see one succeed and the other's
  // setWhere fail (returning zero rows from RETURNING → throw 429).
  // (Audit follow-up: closes the read-then-upsert race the reviewer
  // flagged in PR #63.)
  const now = new Date();
  const claimed = await deps.signup.claimPendingSend({
    id: crypto.randomUUID(),
    email: normalized,
    name: trimmedName,
    now,
    pendingExpiresAt: new Date(now.getTime() + PENDING_TTL_MS),
    windowStartCutoff: new Date(now.getTime() - getSendWindowMs()),
    max: getSendWindowMax(),
  });

  if (!claimed) {
    throw new VerificationError(
      "Too many verification emails sent to this address. Try again in a few minutes.",
      429,
    );
  }

  // Invalidate prior codes for this email.
  await deps.signup.deleteVerificationsForEmail(normalized);

  // For a registered address the code is still generated and stored (so
  // verify-code behaves as for any wrong guess) but never leaves the server.
  const code = generateCode();
  await deps.signup.insertVerification({
    id: crypto.randomUUID(),
    email: normalized,
    codeHash: sha256(code),
    attempts: 0,
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
    createdAt: now,
  });

  try {
    const rendered = registered
      ? renderExistingAccountEmail(`${publicAppBaseUrl().replace(/\/$/, "")}/login`)
      : renderVerificationCodeEmail(code);
    if (process.env.PLAYWRIGHT_E2E_EMAIL_BYPASS !== "true") {
      await withTimeout(
        sender({
          to: normalized,
          subject: registered ? "You already have a Filestor account" : "Your Filestor verification code",
          text: rendered.text,
          html: rendered.html,
        }),
        SEND_TIMEOUT_MS,
      );
    }
  } catch (err) {
    // Roll back the row so the user can retry — leaving a half-issued code
    // would block resend until expiry.
    await deps.signup.deleteVerificationByEmailAndHash(normalized, sha256(code));
    if (err instanceof EmailDispatcherUnconfiguredError) {
      throw new VerificationError(err.message, 503);
    }
    // 503, not 502. Cloudflare's edge intercepts 502 responses from
    // tunneled origins and substitutes its own HTML error page (no CORS
    // headers), which surfaces in the browser as a generic "Failed to
    // fetch" instead of our real message. 503 passes through cleanly.
    // The caller is anonymous, so the provider's text (it can name bounced
    // recipients or describe the email account) goes only to the server
    // log; the response is fixed (MED-683,
    // docs/design/security-signup-verification-dispatch-errors.md).
    console.error("signup verification email dispatch failed", { err });
    throw new VerificationError(SEND_FAILED_MESSAGE, 503);
  }
}

/** Check a code against the row for `email`. On success, delete the row and
 *  mint a one-time signup token. The token is returned to the client (plaintext)
 *  and stored as a hash; the signup gate consumes it on /api/auth/sign-up/email. */
export async function verifyCode(
  deps: SignupVerificationDeps,
  email: string,
  code: string,
): Promise<{ token: string }> {
  const normalized = normalize(email);

  const row = await deps.signup.findVerificationByEmail(normalized);

  if (!row) {
    throw new VerificationError(
      "No verification in progress for this email. Request a new code.",
      404,
    );
  }
  // Refusals never delete the row (Codex review on #817): a concurrent
  // check that already spent an attempt within the limit may still be about
  // to redeem it. An exhausted or expired row can't be spent again, a new
  // code replaces it and purgeExpired removes it; only redemption deletes.
  const expired = (): never => {
    throw new VerificationError("This code has expired. Request a new one.", 410);
  };
  const tooMany = (): never => {
    throw new VerificationError(
      "Too many incorrect attempts. Request a new code.",
      429,
    );
  };
  if (row.expiresAt.getTime() < Date.now()) expired();
  if (row.attempts >= MAX_ATTEMPTS) tooMany();

  // FIX-83 (docs/design/fix-83-signup-verification-atomic.md): every check
  // spends its attempt in one conditional UPDATE before the code is
  // compared, so concurrent guesses can't share one read of `attempts`, and
  // the hash compared is the one the attempt was spent against.
  const reserved = await deps.signup.reserveVerificationAttempt(row.id, MAX_ATTEMPTS, new Date());
  if (!reserved) {
    // Spent by concurrent checks, or replaced, redeemed or expired meanwhile.
    const current = await deps.signup.findVerificationByEmail(normalized);
    if (!current || current.id !== row.id) {
      throw new VerificationError("No verification in progress for this email. Request a new code.", 404);
    }
    if (current.expiresAt.getTime() < Date.now()) expired();
    return tooMany();
  }
  if (reserved.codeHash !== sha256(code.trim())) {
    throw new VerificationError("That code is incorrect. Try again.", 400);
  }

  // Code matches. Redeem it once: of concurrent correct checks, only the
  // one whose DELETE removed the row mints a signup token.
  if (!(await deps.signup.redeemVerification(row.id, reserved.codeHash))) {
    throw new VerificationError("No verification in progress for this email. Request a new code.", 404);
  }

  const token = randomToken();
  const now = new Date();
  await deps.signup.insertSignupToken({
    id: crypto.randomUUID(),
    email: normalized,
    tokenHash: sha256(token),
    expiresAt: new Date(now.getTime() + TOKEN_TTL_MS),
    createdAt: now,
  });

  return { token };
}

/** Check whether a signup token is valid for `email` WITHOUT deleting it.
 *  Used by the signup gate to validate before forwarding to Better Auth, so
 *  a downstream failure doesn't strand the user with a burned token. */
export async function peekSignupToken(
  deps: SignupVerificationDeps,
  email: string,
  token: string,
): Promise<boolean> {
  const normalized = normalize(email);
  const tokenHash = sha256(token);

  const row = await deps.signup.findSignupToken(normalized, tokenHash);
  if (!row) return false;
  if (row.expiresAt.getTime() < Date.now()) {
    // Drop expired rows on the read path; the next peek won't keep finding
    // them. purgeExpired catches anything we miss.
    await deps.signup.deleteSignupTokenById(row.id);
    return false;
  }
  return true;
}

/** Burn (delete) a signup token. Called after Better Auth's signup succeeds.
 *  Idempotent — already-deleted rows are a no-op. */
export async function burnSignupToken(
  deps: SignupVerificationDeps,
  email: string,
  token: string,
): Promise<void> {
  const normalized = normalize(email);
  const tokenHash = sha256(token);
  await deps.signup.deleteSignupToken(normalized, tokenHash);
}

/** Atomically claim a signup token for payment-first intent creation.
 *  This closes the peek/create/burn race while keeping legacy Better Auth
 *  signup on the non-Stripe path on the older peek+burn behavior. */
export async function claimSignupToken(
  deps: SignupVerificationDeps,
  email: string,
  token: string,
): Promise<boolean> {
  const normalized = normalize(email);
  const tokenHash = sha256(token);
  return deps.signup.claimSignupToken(normalized, tokenHash, new Date());
}

/** Delete the pending_user row for an email. Called from the signup-token
 *  gate once the gate confirms the wizard's signup token is valid — at that
 *  point the user has earned promotion to the real `user` table and the
 *  pending row is no longer needed. Best-effort: failure to delete only
 *  leaves an orphan row that the purgeExpired cron will reap. */
export async function clearPendingUser(
  deps: SignupVerificationDeps,
  email: string,
): Promise<void> {
  await deps.signup.deletePendingUser(normalize(email));
}

/** Periodic-ish best-effort cleanup. The signup-verification routes call
 *  this opportunistically so expired rows don't accumulate. */
export async function purgeExpired(deps: SignupVerificationDeps): Promise<void> {
  await deps.signup.purgeExpired(new Date());
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}
