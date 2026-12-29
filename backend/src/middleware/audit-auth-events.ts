import { auditRequestContext } from "./audit-request-context";
/**
 * Auth-event audit recorder for security-relevant Better Auth flows
 * (sign-in / sign-out / failed sign-in / password reset / 2FA toggle).
 *
 * The `AUDIT_ACTIONS` "Auth (security-relevant)" family existed without
 * a single emit site — exactly the events an owner reviewing
 * `/api/audit-log` after a suspected compromise needs. Better Auth has
 * no native audit hook for these, so (like `audit-auth.ts` does for
 * org-member mutations) we hang off the catch-all in
 * `middleware/auth-handler.ts`.
 *
 * Identity-resolution per event differs because of WHEN the material
 * exists:
 *  - sign-in success mints the session in the RESPONSE Set-Cookie, so
 *    we resolve the fresh session from response cookies. An MFA-gated
 *    sign-in returns no session cookie (the `two_factor` challenge
 *    cookie instead) — that's skipped here and recorded when
 *    `/two-factor/verify-totp` (or verify-backup-code) completes the
 *    sign-in.
 *  - sign-out / password-reset / MFA-verify consume their material
 *    (session row / verification rows), so identity is snapshotted
 *    BEFORE the handler runs (`resolveAuthAuditPreContext`). For
 *    MFA-verify the snapshot also attributes FAILED second-factor
 *    attempts — a strong compromise signal (password already passed).
 *  - OAuth callbacks (GET /callback/google) answer 302 with the session
 *    in Set-Cookie — resolved like sign-in, keyed on the cookie rather
 *    than response.ok.
 *  - 2FA disable rotates the session (new one in Set-Cookie, request's
 *    deleted), so it's resolved from the response cookies. 2FA
 *    ENABLE is recorded at the enrollment-confirmation verify-totp (the
 *    enable endpoint alone doesn't flip anything — see AUTH_EVENT_PATHS).
 *
 * `audit_log.organization_id` is NOT NULL, so events are written to the
 * orgs the user belongs to — the session's active org when one is set,
 * otherwise every membership (failed sign-ins are relevant to each org
 * the account can access). Users with no membership are skipped.
 * Failed sign-ins for unknown identifiers are also skipped: there is no
 * org to attach them to, and logging attacker-chosen strings would let
 * anonymous callers spam audit rows.
 *
 * Everything is fire-and-forget; audit failures never break auth flows.
 */
import type { Auth } from "../auth";
import {
  AUDIT_ACTIONS,
  type AuthEventAuditService,
} from "../services/audit.service";
import type { AuthReadRepository } from "../services/auth-read-ports";

/** The adapter resolves Better Auth identity; the injected use case owns
 *  membership audience selection and audit writes. */
export interface AuthAuditDeps {
  authRead: AuthReadRepository;
  authEventAudit: Pick<AuthEventAuditService, "record">;
}

export type AuthAuditEvent =
  | "sign-in"
  | "oauth-sign-in"
  | "mfa-verify"
  | "sign-out"
  | "password-reset"
  | "two-factor-disable";

/** Explicit path map (no wildcards) — same rationale as
 *  `ORG_MEMBER_AUDIT_PATHS`: a future Better Auth endpoint must not get
 *  silently auto-audited under a wrong label.
 *
 *  Deliberately NOT mapped: `/two-factor/enable`. With the default
 *  verification-on-enable behavior (see the twoFactor() options in
 *  auth.ts), that endpoint only BEGINS enrollment — it hands back the
 *  TOTP URI and nothing flips until the user proves their authenticator
 *  via verify-totp. The TwoFactorEnable event is emitted at that
 *  confirmation step instead (see the mfa-verify branch below), so an
 *  abandoned setup dialog never fakes a successful-enable audit row. */
const AUTH_EVENT_PATHS: Record<string, AuthAuditEvent> = {
  "/api/auth/sign-in/email": "sign-in",
  "/api/auth/sign-in/username": "sign-in",
  "/api/auth/two-factor/verify-totp": "mfa-verify",
  "/api/auth/two-factor/verify-backup-code": "mfa-verify",
  "/api/auth/sign-out": "sign-out",
  "/api/auth/reset-password": "password-reset",
  // J/5's recovery endpoint is the same reset, so it records the same
  // payload-free org event; its token outcome goes only to the account
  // audience (docs/design/api-token-password-reset-recovery.md §6).
  "/api/auth/reset-password-recovery": "password-reset",
  "/api/auth/two-factor/disable": "two-factor-disable",
};

export function authAuditEventForPath(pathname: string, method: string): AuthAuditEvent | null {
  const m = method.toUpperCase();
  // OAuth callbacks are GETs — the session is minted on the redirect
  // response. The signup/invitation Google callbacks never reach the
  // auth handler (index.ts intercepts them by their flow cookies), so
  // a match here is a plain sign-in.
  if (m === "GET") {
    return pathname === "/api/auth/callback/google" ? "oauth-sign-in" : null;
  }
  if (m !== "POST") return null;
  return AUTH_EVENT_PATHS[pathname] ?? null;
}

/** Events whose request body carries identity material we need
 *  (failed-sign-in identifier, reset token). The handler consumes the
 *  body, so `auth-handler.ts` clones it for these up front. */
export function authAuditEventNeedsBody(event: AuthAuditEvent): boolean {
  return event === "sign-in" || event === "password-reset";
}

export interface AuthAuditPreContext {
  userId: string;
  activeOrganizationId: string | null;
}

/** Snapshot identity for events whose material the Better Auth handler
 *  destroys: sign-out revokes the session row; reset-password deletes
 *  the `reset-password:<token>` verification row. Must run BEFORE
 *  `auth.handler(request)`. Returns null when nothing resolvable. */
export async function resolveAuthAuditPreContext(params: {
  auth: Auth;
  request: Request;
  event: AuthAuditEvent;
  bodyClone: unknown;
  deps: AuthAuditDeps;
}): Promise<AuthAuditPreContext | null> {
  const { auth, request, event, bodyClone, deps } = params;
  try {
    if (event === "sign-out") {
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session) return null;
      return {
        userId: session.user.id,
        activeOrganizationId: session.session.activeOrganizationId ?? null,
      };
    }
    if (event === "password-reset") {
      // Mirror of Better Auth's reset flow: the verification row is
      // keyed `reset-password:${token}` with `value = userId` (see
      // dist/api/routes/password.mjs). Kept in sync the same way the
      // two-factor-oauth-hook mirrors the `two_factor` cookie name.
      const token = resetTokenFromRequest(request, bodyClone);
      if (!token) return null;
      const value = await deps.authRead.verificationValue(`reset-password:${token}`);
      return value ? { userId: value, activeOrganizationId: null } : null;
    }
    if (event === "mfa-verify") {
      // The MFA challenge rides the signed `two_factor` cookie whose
      // payload is a one-time verification identifier (`2fa-…`) with
      // `value = userId` — same internals the two-factor-oauth-hook
      // mirrors. A successful verify consumes the row, so snapshot
      // BEFORE the handler; on failure this lets us attribute the
      // attempt. We don't verify the cookie signature here: the
      // identifier must exist in the DB to resolve, and only the
      // legitimate challenge flow can mint one — a replayed cookie IS
      // an MFA attempt against that user, which is what we record.
      const identifier = twoFactorIdentifierFromCookies(request.headers.get("cookie"));
      if (!identifier) return null;
      const value = await deps.authRead.verificationValue(identifier);
      return value ? { userId: value, activeOrganizationId: null } : null;
    }
  } catch {
    // Pre-resolution is best-effort; the actual auth flow must proceed.
  }
  return null;
}

/** Pull the `2fa-…` verification identifier out of the (signed)
 *  `two_factor` cookie. The cookie name carries Better Auth's prefix
 *  (`better-auth.two_factor`, `__Secure-better-auth.two_factor` in
 *  prod), and the signed value is `<identifier>.<signature>`,
 *  URL-encoded — the identifier itself never contains a dot. */
function twoFactorIdentifierFromCookies(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== "two_factor" && !name.endsWith(".two_factor")) continue;
    let value = part.slice(eqIdx + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* keep raw */
    }
    const identifier = value.split(".")[0];
    if (identifier?.startsWith("2fa-")) return identifier;
  }
  return null;
}

function resetTokenFromRequest(request: Request, bodyClone: unknown): string | null {
  if (bodyClone && typeof bodyClone === "object") {
    const token = (bodyClone as Record<string, unknown>).token;
    if (typeof token === "string" && token) return token;
  }
  return new URL(request.url).searchParams.get("token");
}

/** Record the audit row(s) for a completed auth request. Fire-and-forget
 *  from `auth-handler.ts` — never throws. */
export async function recordAuthEventAudit(params: {
  auth: Auth;
  request: Request;
  response: Response;
  event: AuthAuditEvent;
  bodyClone: unknown;
  preContext: AuthAuditPreContext | null;
  deps: AuthAuditDeps;
}): Promise<void> {
  const { auth, request, response, event, bodyClone, preContext, deps } = params;
  try {
    const requestMeta = auditRequestContext(request);

    switch (event) {
      case "sign-in":
      case "mfa-verify": {
        if (response.ok) {
          // verify-totp serves TWO flows. With a session already on the
          // REQUEST it's the 2FA ENROLLMENT confirmation — the signed-in
          // user proving their authenticator before twoFactorEnabled
          // flips (the /two-factor/enable endpoint alone enables
          // nothing; see AUTH_EVENT_PATHS). That's the real
          // TwoFactorEnable moment. Scoped to verify-totp: backup codes
          // play no part in enrollment.
          if (
            event === "mfa-verify" &&
            new URL(request.url).pathname.endsWith("/two-factor/verify-totp")
          ) {
            const requestSession = await auth.api.getSession({ headers: request.headers });
            if (requestSession) {
              await deps.authEventAudit.record({
                userId: requestSession.user.id,
                activeOrganizationId: requestSession.session.activeOrganizationId ?? null,
                action: AUDIT_ACTIONS.TwoFactorEnable,
                metadata: null,
                ...requestMeta,
              });
              return;
            }
          }
          // Otherwise a fresh session lives in the response's
          // Set-Cookie. When the sign-in is MFA-gated there is no
          // session yet (challenge cookie only) — getSession returns
          // null and we skip; the verify-totp completion logs the
          // AuthSignIn instead.
          const session = await sessionFromResponseCookies(auth, response);
          if (!session) return;
          await deps.authEventAudit.record({
            userId: session.user.id,
            activeOrganizationId: session.session.activeOrganizationId ?? null,
            action: AUDIT_ACTIONS.AuthSignIn,
            metadata: event === "mfa-verify" ? { mfa: true } : null,
            ...requestMeta,
          });
          return;
        }
        // Failed attempt. Rate-limit rejections are noise, not attempts.
        if (response.status === 429) return;
        if (event === "mfa-verify") {
          // Wrong/expired TOTP or backup code on a live challenge —
          // the user passed the password gate, so a failed second
          // factor is a strong compromise signal. Identity comes from
          // the pre-handler challenge-cookie snapshot.
          if (!preContext) return;
          await deps.authEventAudit.record({
            userId: preContext.userId,
            activeOrganizationId: null, // concerns every org
            action: AUDIT_ACTIONS.AuthSignInFailed,
            metadata: { stage: "mfa", status: response.status },
            ...requestMeta,
          });
          return;
        }
        // Plain sign-in failure — only meaningful for bodies that name
        // an identifier we can map to a real account (and its orgs).
        const identifier = signInIdentifier(bodyClone);
        if (!identifier) return;
        const account = await findUserByIdentifier(deps.authRead, identifier);
        if (!account) return;
        await deps.authEventAudit.record({
          userId: account.id,
          activeOrganizationId: null, // failed attempts concern every org
          action: AUDIT_ACTIONS.AuthSignInFailed,
          metadata: { identifier, status: response.status },
          ...requestMeta,
        });
        return;
      }
      case "sign-out": {
        if (!response.ok || !preContext) return;
        await deps.authEventAudit.record({
          userId: preContext.userId,
          activeOrganizationId: preContext.activeOrganizationId,
          action: AUDIT_ACTIONS.AuthSignOut,
          metadata: null,
          ...requestMeta,
        });
        return;
      }
      case "password-reset": {
        if (!response.ok || !preContext) return;
        await deps.authEventAudit.record({
          userId: preContext.userId,
          activeOrganizationId: null, // resets concern every org
          action: AUDIT_ACTIONS.AuthPasswordReset,
          metadata: null,
          ...requestMeta,
        });
        return;
      }
      case "oauth-sign-in": {
        // OAuth callbacks answer with a 302 redirect, so `response.ok`
        // doesn't apply — the session Set-Cookie is the success signal.
        // Its absence covers both the MFA detour (challenge cookie
        // instead; the verify-* completion records the sign-in) and
        // error redirects.
        if (response.status >= 400) return;
        const session = await sessionFromResponseCookies(auth, response);
        if (!session) return;
        await deps.authEventAudit.record({
          userId: session.user.id,
          activeOrganizationId: session.session.activeOrganizationId ?? null,
          action: AUDIT_ACTIONS.AuthSignIn,
          metadata: { provider: new URL(request.url).pathname.split("/").pop() ?? "oauth" },
          ...requestMeta,
        });
        return;
      }
      case "two-factor-disable": {
        if (!response.ok) return;
        // Disable takes effect immediately (unlike enable) and ROTATES the
        // session: Better Auth mints a new one in the response Set-Cookie
        // and deletes the request's. Resolve the actor from the new one,
        // falling back to the request session for versions that keep it.
        const session =
          (await sessionFromResponseCookies(auth, response)) ??
          (await auth.api.getSession({ headers: request.headers }));
        if (!session) return;
        await deps.authEventAudit.record({
          userId: session.user.id,
          activeOrganizationId: session.session.activeOrganizationId ?? null,
          action: AUDIT_ACTIONS.TwoFactorDisable,
          metadata: null,
          ...requestMeta,
        });
        return;
      }
    }
  } catch (err) {
    console.warn("recordAuthEventAudit failed (swallowed)", {
      event,
      err: (err as Error).message ?? "",
    });
  }
}

/** Resolve the session a successful sign-in just minted. The session
 *  cookie only exists in the response's Set-Cookie headers, so rebuild
 *  a Cookie header from them and ask Better Auth. Returns null when no
 *  session cookie was set (e.g. the MFA challenge path). */
async function sessionFromResponseCookies(auth: Auth, response: Response) {
  const setCookies = response.headers.getSetCookie();
  if (setCookies.length === 0) return null;
  const cookieHeader = setCookies
    .map((c) => c.split(";")[0]?.trim())
    .filter((pair): pair is string => {
      // Drop deletions (`name=`) but keep real values — base64 cookie
      // signatures can legitimately end in `=` padding, so only an
      // EMPTY value marks a cleared cookie.
      if (!pair) return false;
      const eq = pair.indexOf("=");
      return eq > 0 && eq < pair.length - 1;
    })
    .join("; ");
  if (!cookieHeader) return null;
  return auth.api.getSession({ headers: new Headers({ cookie: cookieHeader }) });
}

function signInIdentifier(bodyClone: unknown): string | null {
  if (!bodyClone || typeof bodyClone !== "object") return null;
  const b = bodyClone as Record<string, unknown>;
  if (typeof b.email === "string" && b.email) return b.email;
  if (typeof b.username === "string" && b.username) return b.username;
  return null;
}

async function findUserByIdentifier(
  authRead: AuthReadRepository,
  identifier: string,
): Promise<{ id: string } | null> {
  const normalized = identifier.trim().toLowerCase();
  // Email first (the common path), then the username plugin's column.
  const byEmail = await authRead.findUserIdByEmail(normalized);
  if (byEmail) return { id: byEmail };
  const byUsername = await authRead.findUserIdByUsername(normalized);
  return byUsername ? { id: byUsername } : null;
}
