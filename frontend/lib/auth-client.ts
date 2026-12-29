"use client";

import { useEffect, useState } from "react";
import { createAuthClient } from "better-auth/react";
import { organizationClient, usernameClient, adminClient, twoFactorClient } from "better-auth/client/plugins";
import { ac, roles } from "./permissions";
import { clearRecentItems } from "./recent-items";
import { HOME_PATH } from "./landing";

// Always same-origin. Better Auth concatenates `AUTH_URL + "/api/auth/..."`
// internally; with `AUTH_URL = ""` the result is a relative path that the
// browser resolves to the current origin. Next.js `rewrites()` proxies it
// to the backend server-to-server — see lib/api.ts for the full rationale.
const AUTH_URL = "";
export const AUTH_ENABLED = process.env.NEXT_PUBLIC_AUTH_ENABLED !== "false";
const DEV_USER_ID = "00000000-0000-0000-0000-000000000001";
const DEV_USER_EMAIL = "local@filestor.local";
const DEV_USER_NAME = "Local User";
const DEV_USERNAME = "local";
const DEV_ORG_ID = "00000000-0000-0000-0000-000000000101";

// `useAppSession` is consumed by many explorer rows. Keep one in-flight and
// briefly cached role lookup per Better Auth session + active organization so
// hook instances share network work without making role changes stale forever.
const ACTIVE_ROLE_CACHE_TTL_MS = 30_000;
const ACTIVE_ROLE_RETRY_MS = 5_000;
const MAX_ACTIVE_ROLE_CACHE_ENTRIES = 32;

type ActiveRoleListener = (role: string | null) => void;
type ActiveRoleCacheEntry = {
  role: string | null | undefined;
  expiresAt: number;
  request?: Promise<string | null>;
  refreshTimer?: ReturnType<typeof setTimeout>;
  listeners: Set<ActiveRoleListener>;
};

const activeRoleCache = new Map<string, ActiveRoleCacheEntry>();

function activeRoleKey(sessionId: string, activeOrganizationId: string | null | undefined): string {
  return `${sessionId}:${activeOrganizationId ?? ""}`;
}

function getActiveRoleEntry(key: string): ActiveRoleCacheEntry {
  const existing = activeRoleCache.get(key);
  if (existing) return existing;
  if (activeRoleCache.size >= MAX_ACTIVE_ROLE_CACHE_ENTRIES) {
    const inactive = [...activeRoleCache].find(([, entry]) => entry.listeners.size === 0);
    if (inactive) {
      if (inactive[1].refreshTimer) clearTimeout(inactive[1].refreshTimer);
      activeRoleCache.delete(inactive[0]);
    }
  }
  const entry: ActiveRoleCacheEntry = {
    role: undefined,
    expiresAt: 0,
    listeners: new Set(),
  };
  activeRoleCache.set(key, entry);
  return entry;
}

function scheduleActiveRoleRefresh(key: string, entry: ActiveRoleCacheEntry): void {
  if (entry.refreshTimer) clearTimeout(entry.refreshTimer);
  entry.refreshTimer = undefined;
  if (entry.listeners.size === 0) return;
  entry.refreshTimer = setTimeout(() => {
    entry.refreshTimer = undefined;
    void getActiveRole(key, true);
  }, Math.max(0, entry.expiresAt - Date.now()));
}

function getActiveRole(key: string, force = false): Promise<string | null> {
  const entry = getActiveRoleEntry(key);
  if (entry.request) return entry.request;
  if (!force && entry.role !== undefined && entry.expiresAt > Date.now()) {
    scheduleActiveRoleRefresh(key, entry);
    return Promise.resolve(entry.role);
  }

  const request = fetch(`${AUTH_URL}/api/auth/organization/get-active-member-role`, {
    credentials: "include",
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`Active role request failed with ${res.status}`);
      const data = await res.json().catch(() => null);
      const role = typeof data?.role === "string" ? data.role : null;
      entry.role = role;
      entry.expiresAt = Date.now() + ACTIVE_ROLE_CACHE_TTL_MS;
      for (const listener of entry.listeners) listener(role);
      return role;
    })
    .catch(() => {
      // Fall back to the base session role and retry transient failures soon.
      entry.role = null;
      entry.expiresAt = Date.now() + ACTIVE_ROLE_RETRY_MS;
      for (const listener of entry.listeners) listener(null);
      return null;
    })
    .finally(() => {
      entry.request = undefined;
      scheduleActiveRoleRefresh(key, entry);
    });
  entry.request = request;
  return request;
}

function subscribeToActiveRole(key: string, listener: ActiveRoleListener): () => void {
  const entry = getActiveRoleEntry(key);
  entry.listeners.add(listener);
  if (entry.role !== undefined) listener(entry.role);
  void getActiveRole(key);
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0 && entry.refreshTimer) {
      clearTimeout(entry.refreshTimer);
      entry.refreshTimer = undefined;
    }
  };
}

export const authClient = createAuthClient({
  baseURL: AUTH_URL,
  plugins: [
    organizationClient({ ac, roles }),
    usernameClient(),
    adminClient(),
    // TOTP-based MFA. When a sign-in response sets `twoFactorRedirect: true`
    // the login page renders the challenge step; account-level enrollment
    // is driven by `authClient.twoFactor.*` from the account page.
    twoFactorClient(),
  ],
});

export function useAppSession() {
  const session = authClient.useSession();
  const sessionId = session.data?.session?.id;
  const activeOrganizationId = session.data?.session?.activeOrganizationId;
  const roleKey = AUTH_ENABLED && sessionId ? activeRoleKey(sessionId, activeOrganizationId) : null;
  const cachedRole = (key: string | null) => (key ? activeRoleCache.get(key)?.role ?? null : null);
  // The looked-up role, tagged with the session + workspace it belongs to:
  // after a switch it never applies to the next workspace, even for the one
  // render before the new lookup answers. A component mounting after the
  // role is known starts from the shared cache instead of Better Auth's base
  // role.
  const [resolved, setResolved] = useState<{ key: string | null; role: string | null }>(() => ({
    key: roleKey,
    role: cachedRole(roleKey),
  }));

  useEffect(() => {
    if (!roleKey) return;
    return subscribeToActiveRole(roleKey, (role) => setResolved({ key: roleKey, role }));
  }, [roleKey]);

  const activeRole = !AUTH_ENABLED ? "owner" : resolved.key === roleKey ? resolved.role : cachedRole(roleKey);

  if (AUTH_ENABLED) {
    if (!session.data?.user) {
      return session;
    }

    const userWithAppRole = session.data.user as typeof session.data.user & { appRole?: string };
    return {
      ...session,
      /**
       * Whether `data.user.role` is the looked-up active-workspace role.
       * False while the lookup is pending or after it failed, when the role
       * is Better Auth's base account role — which can read as a workspace
       * role (`admin`) without being one. Anything that requests data or
       * enables commands by workspace role checks this, never the string.
       */
      roleResolved: activeRole !== null,
      data: {
        ...session.data,
        user: {
          ...session.data.user,
          role: activeRole ?? session.data.user.role,
          appRole: userWithAppRole.appRole ?? "user",
        },
      },
    };
  }

  return {
    data: {
      session: {
        id: "dev-session",
        token: null,
        activeOrganizationId: DEV_ORG_ID,
      },
      user: {
        id: DEV_USER_ID,
        email: DEV_USER_EMAIL,
        name: DEV_USER_NAME,
        username: DEV_USERNAME,
        role: "owner",
        appRole: "app_admin",
      },
    },
    error: null,
    isPending: false,
    roleResolved: true,
    refetch: session.refetch,
  };
}

/** True if the current user is a platform-level admin (operator). */
export function isAppAdminUser(user: { appRole?: string | null } | null | undefined): boolean {
  return user?.appRole === "app_admin";
}

export async function signInWithGoogle(
  callbackPath = HOME_PATH,
  options: { requestSignUp?: boolean } = {},
): Promise<void> {
  // Resolve to an absolute URL against the frontend origin. Better Auth would
  // otherwise treat a bare path as relative to its own baseURL (the backend
  // host), which serves no UI and 404s.
  let callbackURL = callbackPath;
  if (typeof window !== "undefined") {
    try {
      callbackURL = new URL(callbackPath, window.location.origin).toString();
    } catch {
      // origin unavailable (e.g. jsdom default) — fall back to relative path.
    }
  }
  let errorCallbackURL: string | undefined;
  if (typeof window !== "undefined") {
    try {
      errorCallbackURL = new URL(
        window.location.pathname + window.location.search,
        window.location.origin,
      ).toString();
    } catch {
      errorCallbackURL = undefined;
    }
  }
  try {
    const result = await authClient.signIn.social({
      provider: "google",
      callbackURL,
      errorCallbackURL,
      requestSignUp: options.requestSignUp,
    });
    const authError = (result as {
      error?: { status?: number; code?: string; message?: string } | string | null;
    } | undefined)?.error;
    if (authError) {
      const status = typeof authError === "string" ? undefined : authError.status;
      const code = typeof authError === "string" ? undefined : authError.code;
      const message = typeof authError === "string" ? authError : authError.message;
      if (status === 429) {
        throw new Error("Too many sign-in attempts. Wait a few minutes, then try again.");
      }
      if (code === "INVALID_CALLBACK_URL" || code === "INVALID_ORIGIN") {
        throw new Error("Google sign-in isn't configured for this site address.");
      }
      throw new Error(message || "Couldn't start Google sign-in");
    }
  } catch (err) {
    if (err instanceof TypeError && /fetch/i.test(err.message)) {
      throw new Error("Couldn't start Google sign-in. Check that the backend is running and Google OAuth is configured.");
    }
    throw err;
  }
}

export function startInvitationGoogleSignIn(invitationId: string): void {
  const params = new URLSearchParams({ invitationId });
  window.location.href = `${AUTH_URL}/api/invitation/google/start?${params.toString()}`;
}

export async function signOutUser(): Promise<void> {
  // Home's recent items never outlive the session that recorded them
  // (docs/design/ui-refresh.md Appendix A, Recent items) — but they stay
  // while that session does: they are cleared once sign-out has succeeded.
  if (!AUTH_ENABLED) {
    // The dev auth bypass has no session to end: clear, then reload into
    // the landing page.
    clearRecentItems();
    window.location.href = HOME_PATH;
    return;
  }
  const result = await authClient.signOut();
  // Better Auth answers a failed sign-out with `{ error }` rather than
  // rejecting. The session is still live: stay here and let the caller say
  // so and retry (docs/design/ui-refresh.md § 4.2, Account menu), instead
  // of sending a signed-in visitor to the marketing page.
  if ((result as { error?: unknown } | undefined)?.error) throw new Error("Couldn't sign out.");
  clearRecentItems();
  window.location.href = "/";
}
