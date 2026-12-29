"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * Server-side hint about whether the visitor *probably* has a session.
 *
 * Why this exists: Better Auth's `useSession` hook can't tell server and
 * client to agree on a starting value — the server has no cookie access
 * via `useSession`, so it renders the signed-out controls; the client
 * may have a cached signed-in session, so its first paint differs.
 * Either of the two failure modes hurts:
 *   - Render placeholder, swap to AccountMenu → visible jump (Log-In/
 *     Sign-Up replaced by a smaller avatar)
 *   - Render Log-In/Sign-Up unconditionally → also swaps to AccountMenu
 *     for signed-in users
 *
 * Fix: the root layout reads the session cookie's PRESENCE (not its
 * validity — that's still verified by `useSession`'s background fetch)
 * and passes a boolean hint into this context. Components that gate
 * markup on auth state read the hint as their initial render state so
 * SSR and the first client paint agree.
 *
 * False positives (stale cookie, expired session) cause one swap from
 * AccountMenu to Log-In/Sign-Up when the fetch returns null — same
 * cost as not having the hint at all. False negatives don't happen:
 * if there's no cookie, there's no session.
 */
const AuthHintContext = createContext<boolean>(false);

export function AuthHintProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <AuthHintContext.Provider value={value}>{children}</AuthHintContext.Provider>;
}

export function useAuthHint(): boolean {
  return useContext(AuthHintContext);
}
