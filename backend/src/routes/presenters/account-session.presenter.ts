import type { AccountSessionListResponse } from "@filestor/shared/account-sessions";
import type { AccountSessionRecord } from "../../services/account-session-ports";

const MAX_USER_AGENT_CODE_POINTS = 512;

/** Field by field; the owner ID stays internal. The user agent is the only
 *  free text and is cut to 512 code points (never a lone surrogate). */
export function presentAccountSessions(sessions: readonly AccountSessionRecord[]): AccountSessionListResponse {
  return {
    sessions: sessions.map(session => ({
      id: session.id,
      createdAt: session.createdAt.toISOString(), updatedAt: session.updatedAt.toISOString(), expiresAt: session.expiresAt.toISOString(),
      userAgent: typeof session.userAgent === "string" && session.userAgent.length > 0
        ? Array.from(session.userAgent).slice(0, MAX_USER_AGENT_CODE_POINTS).join("") : null,
    })),
  };
}
