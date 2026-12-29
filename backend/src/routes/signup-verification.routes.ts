import { sessionCookieHeaders } from "../middleware/session-cookie";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { appBaseUrl, isGoogleAuthEnabled } from "../auth";
import {
  sendSignupVerification,
  verifyCode,
  VerificationError,
} from "../services/signup-verification.service";
import { buildSignedFlowCookie, flowCookieName, maybeRateLimitSignup } from "../security";
import {
  completePaidSignupIntent,
  prepareEmailSignupIntent,
  prepareGoogleSignup,
  getSignupIntentByToken,
  SignupAccountExistsError,
  SignupIntentError,
} from "../services/signup-intent.service";
import { createDomainErrorPlugin } from "../middleware/domain-errors";
import { exchangeGoogleAuthorizationCode } from "../services/google-oauth.service";
import { cookieValue } from "../utils/cookies";
import { googleOAuthCallbackUrl } from "../utils/google-oauth";
import type { SignupDeps } from "../services/signup-ports";

const GOOGLE_STATE_COOKIE = "filestor_signup_google_state";

/** Encode the state + nonce as one cookie value so we don't need a
 *  second cookie to carry the nonce. Both are random UUIDs joined by
 *  ":" — the colon is safe because UUIDs only contain [0-9a-f-]. */
function encodeStateNonce(state: string, nonce: string): string {
  return `${state}:${nonce}`;
}
function decodeStateNonce(raw: string | null): { state: string; nonce: string } | null {
  if (!raw) return null;
  const [state, nonce] = raw.split(":");
  if (!state || !nonce) return null;
  return { state, nonce };
}

function redirectWithClearedState(url: string, extraCookies: string[] = []): Response {
  return new Response(null, {
    status: 302,
    headers: [
      ["Location", url],
      ["Set-Cookie", buildSignedFlowCookie({ name: GOOGLE_STATE_COOKIE, value: "", maxAgeSeconds: 0 })],
      ...extraCookies.map((cookie) => ["Set-Cookie", cookie] as [string, string]),
    ],
  });
}

export function isSignupGoogleCallbackRequest(request: Request): boolean {
  return cookieValue(request.headers.get("cookie"), flowCookieName(GOOGLE_STATE_COOKIE)) !== null;
}

export async function handleSignupGoogleCallback(deps: SignupDeps, request: Request): Promise<Response> {
  if (!isGoogleAuthEnabled()) {
    return redirectWithClearedState(`${appBaseUrl()}/signup?error=google-disabled`);
  }
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const cookieRaw = cookieValue(request.headers.get("cookie"), flowCookieName(GOOGLE_STATE_COOKIE));
  const stored = decodeStateNonce(cookieRaw);
  if (!state || !stored || stored.state !== state) {
    return redirectWithClearedState(`${appBaseUrl()}/signup?error=google-state`);
  }
  const code = url.searchParams.get("code");
  if (!code) {
    return redirectWithClearedState(`${appBaseUrl()}/signup?error=google-canceled`);
  }
  try {
    // Verify the nonce claim matches what we sent in the auth URL.
    // Protects against ID-token replay: an attacker who steals an
    // id_token from another OAuth flow can't reuse it here because
    // the nonce won't match our session's expected value. (Audit
    // finding 2.6.)
    const googleIdentity = await exchangeGoogleAuthorizationCode(code, googleOAuthCallbackUrl(), {
      expectedNonce: stored.nonce,
    });
    const result = await prepareGoogleSignup(deps, googleIdentity);
    return result.kind === "provisioned"
      ? redirectWithClearedState(`${appBaseUrl()}/signup`, sessionCookieHeaders(result.session))
      : redirectWithClearedState(`${appBaseUrl()}/signup#intent=${encodeURIComponent(result.intentToken)}`);
  } catch (err) {
    // An expected outcome, not a failure: the identity or its email already
    // has an account. Its own fixed code lets the page point to sign-in; the
    // user has just proved control of that Google identity, so this tells
    // them nothing new (MED-675, docs/design/signup-google-error-messages.md).
    if (err instanceof SignupAccountExistsError) {
      return redirectWithClearedState(`${appBaseUrl()}/signup?error=google-account-exists`);
    }
    // A fixed code, like the branches above: the error can be a database,
    // token-exchange or runtime failure, and its text must not reach the
    // URL bar, browser history or referrer logs. The detail is logged only
    // (MED-674, docs/design/security-signup-google-callback-errors.md).
    console.error("signup google callback failed", { err });
    return redirectWithClearedState(`${appBaseUrl()}/signup?error=google-failed`);
  }
}

/** Public routes for the wizard's step-2 email verification. No auth — the
 *  user hasn't signed up yet. Abuse guards: (a) the per-IP "signup"
 *  rate-limit bucket on every mutating handler below (`maybeRateLimitSignup`
 *  — NOT `maybeRateLimitAuthRequest`, which only matches `/api/auth/*` and
 *  no-ops here), (b) the per-email send budget in the service, and (c) the
 *  HMAC-signed Cloudflare Worker call for actual dispatch.
 *
 *  The send use case opportunistically purges expired rows after delivery. */
export function createSignupVerificationRoutes(auth: Auth, deps: SignupDeps) {
  // No createAuthPlugin here (anonymous surface) — mount the shared
  // domain-error mapper so VerificationError/SignupIntentError keep
  // their inventoried statuses if a catch is ever dropped.
  return new Elysia({ prefix: "/api/signup" })
    .use(createDomainErrorPlugin())
    .post(
      "/send-verification",
      async ({ request, body, set }) => {
        const limited = maybeRateLimitSignup(request);
        if (limited) return limited;

        try {
          await sendSignupVerification(deps, body.email, body.name);
          return { ok: true };
        } catch (err) {
          if (err instanceof VerificationError) {
            set.status = err.status;
            return { error: err.message };
          }
          set.status = 500;
          return { error: "Couldn't send verification email" };
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          email: t.String({ format: "email" }),
          name: t.String({ minLength: 1, maxLength: 200 }),
        }),
      },
    )
    .post(
      "/verify-code",
      async ({ request, body, set }) => {
        const limited = maybeRateLimitSignup(request);
        if (limited) return limited;

        try {
          const result = await verifyCode(deps, body.email, body.code);
          return result;
        } catch (err) {
          if (err instanceof VerificationError) {
            set.status = err.status;
            return { error: err.message };
          }
          set.status = 500;
          return { error: "Couldn't verify the code" };
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          email: t.String({ format: "email" }),
          code: t.String({ minLength: 4, maxLength: 10 }),
        }),
      },
    )
    .post(
      "/intent/email",
      async ({ request, body, set }) => {
        const limited = maybeRateLimitSignup(request);
        if (limited) return limited;

        try {
          return await prepareEmailSignupIntent(deps, body);
        } catch (err) {
          if (err instanceof SignupIntentError) {
            set.status = err.statusCode;
            return { error: err.message };
          }
          set.status = 500;
          return { error: "Couldn't prepare signup" };
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          email: t.String({ format: "email" }),
          name: t.String({ minLength: 1, maxLength: 200 }),
          password: t.String({ minLength: 8, maxLength: 128 }),
          signupToken: t.String({ minLength: 20, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" }),
        }),
      },
    )
    .get(
      "/intent/:token",
      async ({ params, set }) => {
        try {
          const row = await getSignupIntentByToken(deps, params.token);
          return {
            email: row.email,
            name: row.name,
            provider: row.provider,
            plan: row.plan,
            status: row.status,
          };
        } catch (err) {
          if (err instanceof SignupIntentError) {
            set.status = err.statusCode;
            return { error: err.message };
          }
          set.status = 500;
          return { error: "Couldn't load signup session" };
        }
      },
      { ...apiTokenUnavailable,
        params: t.Object({
          token: t.String({ minLength: 20, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" }),
        }),
      },
    )
    .get("/google/start", () => {
      if (!isGoogleAuthEnabled()) {
        return redirectWithClearedState(`${appBaseUrl()}/signup?error=google-disabled`);
      }
      const state = crypto.randomUUID();
      // Nonce bound to the auth request. Google echoes this back in the
      // ID token's `nonce` claim; the callback compares to detect replay
      // of an id_token captured from another OAuth flow.
      const nonce = crypto.randomUUID();
      const redirectUri = googleOAuthCallbackUrl();
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("nonce", nonce);
      authUrl.searchParams.set("prompt", "select_account");
      return new Response(null, {
        status: 302,
        headers: {
          Location: authUrl.toString(),
          "Set-Cookie": buildSignedFlowCookie({
            name: GOOGLE_STATE_COOKIE,
            value: encodeURIComponent(encodeStateNonce(state, nonce)),
            maxAgeSeconds: 600,
          }),
        },
      });
    }, apiTokenUnavailable)
    .get("/google/callback", async ({ request }) => handleSignupGoogleCallback(deps, request), apiTokenUnavailable)
    .post(
      "/complete",
      async ({ request, body }) => {
        const limited = maybeRateLimitSignup(request);
        if (limited) return limited;

        try {
          const result = await completePaidSignupIntent(deps, {
            auth,
            sessionId: body.sessionId,
            intentToken: body.intentToken,
          });
          return new Response(JSON.stringify({
            ok: true,
            email: result.email,
            name: result.name,
            plan: result.plan,
            // The account exists but no session was minted (a re-check of
            // the ban / 2FA / subscription invariants refused it) — the
            // wizard routes to /login. Never says which check tripped.
            requiresLogin: result.requiresLogin,
          }), {
            status: 200,
            headers: [
              ["Content-Type", "application/json"],
              ...sessionCookieHeaders(result.session).map((cookie) => ["Set-Cookie", cookie] as [string, string]),
            ],
          });
        } catch (err) {
          // Anonymous caller: only typed SignupIntentError text goes back.
          // Anything else (Stripe, database, runtime) is logged here and
          // answered with a fixed body.
          if (!(err instanceof SignupIntentError)) {
            console.error("signup completion failed", err);
          }
          const status = err instanceof SignupIntentError ? err.statusCode : 500;
          const message = err instanceof SignupIntentError ? err.message : "Couldn't complete signup";
          return new Response(JSON.stringify({ error: message }), {
            status,
            headers: { "Content-Type": "application/json" },
          });
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          sessionId: t.String({ pattern: "^cs_[A-Za-z0-9_]+$", minLength: 5, maxLength: 200 }),
          intentToken: t.String({ minLength: 20, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" }),
        }),
      },
    );
}
