// Host-only auth cookies (FIX-77, docs/design/fix-77-host-only-auth-cookies.md).
// Session, OAuth state and the signup/invitation Google flow cookies used to
// take `Domain=$COOKIE_DOMAIN` (e.g. `.filestor.com`), so every sibling host
// under that parent could read them, and plant its own: a session it chose
// (fixation) or an OAuth state for its own account (login CSRF). Cookies are
// now host-only, so the browser keeps them on the host that set them (APP_URL,
// which reaches the backend through its /api proxy). A provider callback that
// lands on a separate auth host is relayed to APP_URL (FIX-85,
// docs/design/fix-85-callback-relay.md). Leaf module: reads only the env it
// is given.

type Env = Readonly<Record<string, string | undefined>>;

/** Why this auth cookie configuration can't run in production, or null.
 *  Outside production nothing is refused; `COOKIE_DOMAIN` is ignored there
 *  (see `authCookieConfigWarning`). */
export function authCookieConfigError(env: Env): string | null {
  if (env.NODE_ENV !== "production") return null;
  if (env.COOKIE_DOMAIN?.trim()) {
    return "COOKIE_DOMAIN is no longer supported: auth cookies are host-only, so sibling hosts can't read or plant them. "
      + "Unset it before starting the backend.";
  }
  return null;
}

/** A development warning for a COOKIE_DOMAIN that no longer has any effect. */
export function authCookieConfigWarning(env: Env): string | null {
  if (env.NODE_ENV === "production" || !env.COOKIE_DOMAIN?.trim()) return null;
  return "WARNING: COOKIE_DOMAIN is ignored; auth cookies are host-only (FIX-77)";
}

/** Boot gate: throws in production, warns otherwise. */
export function assertAuthCookieConfig(env: Env, warn: (message: string) => void = console.warn): void {
  const error = authCookieConfigError(env);
  if (error) throw new Error(error);
  const warning = authCookieConfigWarning(env);
  if (warning) warn(warning);
}
