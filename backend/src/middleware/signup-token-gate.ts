import {
  peekSignupToken,
  burnSignupToken,
  clearPendingUser,
  type SignupVerificationDeps,
} from "../services/signup-verification.service";

const HEADER_NAME = "X-Signup-Token";
const REJECTED_MESSAGE =
  "Email verification required. Complete the verification step before signing up.";
/** Cap on the header length BEFORE we attempt any DB lookup. Real
 *  signup tokens are 32-char base64url (24 bytes of entropy); 64 is
 *  generous slack for future format changes. The cap closes a small
 *  but real DoS where an attacker sends arbitrarily-long header
 *  values that flow into `peekSignupToken`'s DB query (audit 3.2). */
const MAX_TOKEN_LENGTH = 64;

type Denial = { status: number; body: { error: string } };

export type GateResult =
  | { deny: Denial; commit?: undefined }
  /** Caller MUST invoke `commit()` only after Better Auth's signup returns a
   *  success status — burning the token before the downstream succeeds would
   *  leave the user unable to retry on a transient Better Auth failure. */
  | { deny: null; commit: () => Promise<void> };

/** Validate the X-Signup-Token without consuming it. Returns either a
 *  {@link Denial} for the caller to surface, or a `commit()` thunk to invoke
 *  once the downstream signup has succeeded.
 *
 *  Token + pending_user cleanup are postponed to `commit()` so that a
 *  Better Auth failure (e.g. transient DB hiccup, password rejected by a
 *  policy) doesn't strand the user — they can retry step 3 with the same
 *  token. */
export async function validateSignupToken(
  deps: SignupVerificationDeps,
  request: Request,
): Promise<GateResult> {
  const token = request.headers.get(HEADER_NAME);
  if (!token) return { deny: { status: 401, body: { error: REJECTED_MESSAGE } } };
  if (token.length > MAX_TOKEN_LENGTH) {
    return { deny: { status: 400, body: { error: "Invalid signup token" } } };
  }

  let email: string | null = null;
  try {
    // Clone so the body can be read here AND by the downstream handler.
    // Bun's Request.clone() produces an independently-readable stream.
    const cloned = request.clone();
    const body = await cloned.json() as { email?: unknown };
    if (typeof body?.email === "string") email = body.email;
  } catch {
    // A body this gate can't parse is a body it can't check the token
    // against, so it fails CLOSED. Previously it forwarded to Better Auth
    // with a no-op commit(): harmless only for as long as Better Auth
    // accepts JSON exclusively for /sign-up/email — the day it also accepts
    // form-encoded bodies, that would have been a way to sign up with no
    // proof of email ownership.
    return { deny: { status: 400, body: { error: "Signup request body must be JSON" } } };
  }

  if (!email) return { deny: { status: 400, body: { error: "Email is required" } } };

  const ok = await peekSignupToken(deps, email, token);
  if (!ok) return { deny: { status: 401, body: { error: REJECTED_MESSAGE } } };

  return {
    deny: null,
    commit: async () => {
      // Best-effort: an orphan token / pending_user row is reaped by the
      // purgeExpired cleanup. We never want commit() to throw.
      await burnSignupToken(deps, email!, token).catch((err) => {
        console.error("signup-token commit: burnSignupToken failed", { email, err });
      });
      await clearPendingUser(deps, email!).catch((err) => {
        console.error("signup-token commit: clearPendingUser failed", { email, err });
      });
    },
  };
}
