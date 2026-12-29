import { makeSignature } from "better-auth/crypto";
import { appBaseUrl, HOST_ONLY_AUTH_COOKIE_PREFIX } from "../auth";
import { SESSION_TTL_MS, type PreparedSession } from "../services/session-provisioning.service";

function betterAuthCookieSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET (or AUTH_SECRET) must be set before minting a session cookie",
    );
  }
  return secret;
}

export async function buildSessionCookie(token: string): Promise<string> {
  const secure = new URL(appBaseUrl()).protocol === "https:";
  // The name Better Auth reads on https (FIX-77): `__Host-` binds it to this host.
  const name = secure ? `${HOST_ONLY_AUTH_COOKIE_PREFIX}.session_token` : "better-auth.session_token";
  const signedToken = `${token}.${await makeSignature(token, betterAuthCookieSecret())}`;
  const attrs = [
    `${name}=${encodeURIComponent(signedToken)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) attrs.push("Secure");
  // Host-only, like Better Auth's own session cookie (FIX-77).
  return attrs.join("; ");
}


class CookieSession implements PreparedSession {
  readonly kind = "prepared-session";
  readonly #header: string;
  constructor(header: string) { this.#header = header; }
  headers(): string[] { return [this.#header]; }
}

export async function prepareSessionDelivery(token: string): Promise<PreparedSession> {
  return new CookieSession(await buildSessionCookie(token));
}

/** HTTP response mapping belongs to the adapter, not the use-case result. */
export function sessionCookieHeaders(session: PreparedSession | null): string[] {
  if (!session) return [];
  if (!(session instanceof CookieSession)) throw new Error("Unknown prepared session delivery");
  return session.headers();
}
