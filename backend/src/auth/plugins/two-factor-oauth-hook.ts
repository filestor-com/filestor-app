/**
 * Better Auth's built-in twoFactor plugin only fires its MFA-redirect hook
 * on password-based sign-ins (`/sign-in/email`, `/sign-in/username`,
 * `/sign-in/phone-number`). OAuth callbacks (`/callback/:provider`) skip
 * the hook because Better Auth treats the OAuth provider as the source of
 * truth for MFA. We want app-level MFA to apply uniformly — so this
 * companion plugin replicates the same hook for OAuth callbacks, and for
 * `/sign-in/social` in case its (disabled) ID-token branch ever mints a
 * session there (docs/design/oauth-idtoken-mfa.md).
 *
 * When a user with `two_factor_enabled = true` completes an OAuth handshake:
 *   1. The just-created session is deleted (the user is NOT signed in yet).
 *   2. A short-lived `two_factor` cookie is set with a one-time verification
 *      identifier (stored in `verification`).
 *   3. The response redirects to the configured challenge URL
 *      (`/login?mfa=required` in our app), where the login page renders the
 *      existing TOTP / backup-code form.
 *   4. On success, Better Auth's verify-totp endpoint reads the cookie,
 *      consumes the verification record, and creates the proper session.
 *
 * The cookie name `two_factor` and the verification-identifier prefix
 * `2fa-` match the constants used internally by `better-auth/plugins/two-
 * factor` — they aren't exported, but they're the values verify-totp reads.
 * If Better Auth ever changes them, this plugin breaks loudly (the verify
 * call would 404 / fail to find the verification), not silently.
 *
 * Backup codes work transparently with this flow: `verifyBackupCode` reads
 * the same `two_factor` cookie, so an OAuth user can fall back to a backup
 * code from the same `/login?mfa=required` page (the "Use a backup code
 * instead" toggle on the login form already wires it up).
 *
 * V1 limitation: no trust-device support. Every OAuth sign-in challenges
 * the user. Adding trust-device support requires importing the (currently
 * private) trust cookie helpers from `better-auth/plugins/two-factor` —
 * deferred until Better Auth exposes them or until users complain about
 * the friction.
 */
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware, isAPIError } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";

export const TWO_FACTOR_COOKIE_NAME = "two_factor";
export const COOKIE_MAX_AGE_SECONDS = 10 * 60;

interface TwoFactorOAuthHookOptions {
  /** Absolute or relative URL to redirect MFA-enrolled OAuth users to.
   *  Resolved per-request (so APP_URL changes at runtime don't bake in). */
  getRedirectURL: () => string;
}

/** Pure-ish handler factored out so the test suite can call it with a fake
 *  `ctx` without spinning up Better Auth's middleware machinery. The plugin
 *  wrapper below just delegates here through `createAuthMiddleware`. */
export async function applyTwoFactorOAuthHook(
  // The Better Auth middleware ctx surface is wide and not fully exported.
  // We type-cast inside this function and at the call sites; tests pass a
  // hand-rolled fake.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
  getRedirectURL: () => string,
): Promise<void> {
  // Better Auth continues after-hooks after an APIError. Preserve a prior
  // failure instead of replacing it with an MFA challenge. A normal OAuth
  // success is itself a 302 APIError, so redirects must still reach this hook.
  const returned = ctx.context.returned;
  if (isAPIError(returned) && returned.statusCode >= 400) {
    ctx.context.setNewSession(null);
    return;
  }
  const newSession = ctx.context.newSession as
    | { user: { id: string; twoFactorEnabled?: boolean }; session: { token: string } }
    | null
    | undefined;
  if (!newSession) return;
  if (!newSession.user.twoFactorEnabled) return;

  // Drop the just-issued session — the user must complete TOTP before
  // getting a real authenticated session. `skipDontRememberMe = true`
  // matches the upstream email hook (Better Auth's
  // `plugins/two-factor/index.mjs`): the "remember this device" preference
  // is a separate cookie and isn't tied to the MFA detour, so expiring it
  // here would clobber an unrelated user choice.
  // Invalidate the dispatch context before any cleanup can throw. Later
  // after-hooks still run if deletion rejects with an APIError.
  ctx.context.setNewSession(null);
  deleteSessionCookie(ctx, true);
  await ctx.context.internalAdapter.deleteSession(newSession.session.token);

  // Set the 2FA challenge cookie and write the matching verification
  // records. verify-totp / verify-backup-code consume all of them: the
  // `2fa-<id>` record maps the cookie to the user, and the
  // `2fa-attempts-<id>` counter is consumed by every verify attempt
  // (Better Auth 1.6 `verifyTwoFactor` → `beginAttempt`) — without it the
  // challenge can never be completed (401 INVALID_TWO_FACTOR_COOKIE).
  const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE_NAME, {
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
  const identifier = `2fa-${generateRandomString(20)}`;
  const expiresAt = new Date(Date.now() + COOKIE_MAX_AGE_SECONDS * 1000);
  await ctx.context.internalAdapter.createVerificationValue({
    value: newSession.user.id,
    identifier,
    expiresAt,
  });
  await ctx.context.internalAdapter.createVerificationValue({
    value: "0",
    identifier: `2fa-attempts-${identifier}`,
    expiresAt,
  });
  await ctx.setSignedCookie(
    cookie.name,
    identifier,
    ctx.context.secret,
    cookie.attributes,
  );

  // The OAuth callback's normal terminal action is a redirect; override
  // the destination to land on the TOTP challenge page. `ctx.redirect`
  // is throw-style in Better Auth's middleware contract.
  throw ctx.redirect(getRedirectURL());
}

export function twoFactorOAuthHook(options: TwoFactorOAuthHookOptions): BetterAuthPlugin {
  return {
    id: "two-factor-oauth-hook",
    hooks: {
      after: [
        {
          matcher(context) {
            // OAuth providers redirect back to `/callback/:provider`.
            // `/sign-in/social` is matched too: its ID-token branch mints
            // a session inline, without any callback. Filestor disables
            // that branch (`disableIdTokenSignIn` in auth.ts), so here the
            // match is defense in depth — if the branch is ever re-enabled
            // (flag dropped, new provider without it), a 2FA user is still
            // challenged. The authorization-code start creates no session,
            // so the handler no-ops on it. See
            // docs/design/oauth-idtoken-mfa.md.
            // `path` is undefined only for pathless server-only endpoints.
            const path = context.path;
            return !!path && (path.startsWith("/callback/") || path === "/sign-in/social");
          },
          handler: createAuthMiddleware(async (ctx) => {
            await applyTwoFactorOAuthHook(ctx, options.getRedirectURL);
          }),
        },
      ],
    },
  };
}
