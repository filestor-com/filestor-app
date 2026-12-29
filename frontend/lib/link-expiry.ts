/**
 * Pure helpers for public links (share links and published pages) and their
 * expiry (docs/design/ui-refresh.md § 4.2, § 5.6, Appendix A "Timers").
 */

/** The longest delay `setTimeout` honors: a signed 32-bit millisecond count.
 *  A longer delay overflows and fires at once, so long waits wake at this
 *  bound and recompute. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

export interface ExpiringLink {
  /** ISO 8601, or null for a link that never expires. */
  expiresAt: string | null;
  /** ISO 8601 once revoked, else null. */
  revokedAt: string | null;
}

/** Live: not revoked, and with no expiry or one still in the future. An
 *  unparseable expiry counts as expired (fail closed: never show a link as
 *  live when its end cannot be read). */
export function isLinkActive(link: ExpiringLink, now: number): boolean {
  if (link.revokedAt) return false;
  if (link.expiresAt === null) return true;
  const expiry = Date.parse(link.expiresAt);
  return Number.isFinite(expiry) && expiry > now;
}

/** The live links among `links`, in their original order. */
export function activeLinks<T extends ExpiringLink>(links: readonly T[], now: number): T[] {
  return links.filter((link) => isLinkActive(link, now));
}

/**
 * Milliseconds until the next live link in `links` expires, capped at
 * `MAX_TIMER_DELAY_MS`; `null` when none of them will (all revoked, expired
 * or never-expiring). A capped wait is a wake-up, not the expiry: the caller
 * recomputes then and schedules the remainder.
 */
export function nextExpiryDelay(links: readonly ExpiringLink[], now: number): number | null {
  let nearest = Infinity;
  for (const link of links) {
    if (!isLinkActive(link, now) || link.expiresAt === null) continue;
    nearest = Math.min(nearest, Date.parse(link.expiresAt));
  }
  if (!Number.isFinite(nearest)) return null;
  return Math.min(Math.max(nearest - now, 0), MAX_TIMER_DELAY_MS);
}
