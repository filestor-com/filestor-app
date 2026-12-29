import type { AuthUserRow } from "./auth-read-ports";

/** Better Auth's admin-plugin ban rule (`banned` with no expiry, or an
 *  expiry still in the future). The session-minting paths that bypass
 *  Better Auth — invitation Google callback, paid signup completion —
 *  re-check it by hand because the plugin's session-create hook never
 *  runs for their hand-inserted `session` rows. */
export function isActiveBan(
  user: Pick<AuthUserRow, "banned" | "banExpires">,
  now = new Date(),
): boolean {
  return user.banned === true && (!user.banExpires || user.banExpires > now);
}
