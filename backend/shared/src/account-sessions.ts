/** J/2 own browser-session metadata (docs/design/api-token-own-sessions.md).
 *  Browser-safe DTOs only: never the session token (the cookie credential),
 *  the IP address, the active organization or impersonation details. */
export interface AccountSessionDto {
  /** The session ID the revoke routes take. Not a credential. */
  id: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  /** The stored user agent, cut to at most 512 code points, or null. */
  userAgent: string | null;
}

/** Active, non-impersonation sessions, newest first. A token has no current
 *  browser session, so no entry is ever marked current. */
export interface AccountSessionListResponse {
  sessions: AccountSessionDto[];
}
