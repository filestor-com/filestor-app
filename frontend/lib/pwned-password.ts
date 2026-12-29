/**
 * Have I Been Pwned "Pwned Passwords" check using the k-anonymity range API.
 *
 * Privacy: we SHA-1 the password client-side and send only the first 5 hex
 * chars of the hash. The endpoint returns ~500 hash suffixes (with breach
 * counts) that share that prefix; we check locally whether our full hash is
 * among them. The password itself — and even its full hash — never leaves
 * the device. SHA-1 is appropriate here even though it's broken for collision
 * resistance: the API uses it as a hash *index*, not as a security primitive.
 *
 * Fail-open: network errors / non-200 responses return { breached: false }
 * with `checkFailed: true`. We'd rather let a signup through than block it
 * on a transient HIBP outage; the check is defense-in-depth.
 *
 * Reference: https://haveibeenpwned.com/API/v3#PwnedPasswords
 */

export type PwnedResult =
  | { breached: true; count: number }
  | { breached: false; checkFailed?: boolean };

const HIBP_RANGE_URL = "https://api.pwnedpasswords.com/range";

/** Per-request timeout. HIBP is normally fast; if it's slow we shouldn't
 *  block signup behind it. */
const TIMEOUT_MS = 3000;

export async function checkPasswordBreached(password: string): Promise<PwnedResult> {
  if (!password) return { breached: false };

  let hashHex: string;
  try {
    hashHex = await sha1Hex(password);
  } catch (err) {
    // crypto.subtle unavailable (very old browser) — fail open.
    warnCheckFailed("sha1", err);
    return { breached: false, checkFailed: true };
  }

  const prefix = hashHex.slice(0, 5);
  const suffix = hashHex.slice(5);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(`${HIBP_RANGE_URL}/${prefix}`, {
      // Ask HIBP to pad its response to obscure the suffix distribution.
      // Costs nothing extra; defense-in-depth against traffic analysis.
      headers: { "Add-Padding": "true" },
      signal: controller.signal,
    });
    if (!res.ok) {
      warnCheckFailed("http", res.status);
      return { breached: false, checkFailed: true };
    }
    const body = await res.text();
    const found = findSuffix(body, suffix);
    return found != null ? { breached: true, count: found } : { breached: false };
  } catch (err) {
    // Common cause of a silent failure: CSP `connect-src` doesn't allow
    // `https://api.pwnedpasswords.com`. The browser blocks the fetch and
    // throws a TypeError. Log loudly so this doesn't go unnoticed again.
    warnCheckFailed("fetch", err);
    return { breached: false, checkFailed: true };
  } finally {
    clearTimeout(timer);
  }
}

function warnCheckFailed(stage: string, detail: unknown): void {
  if (typeof console !== "undefined") {
    console.warn(
      `[pwned-password] check failed at ${stage} — allowing the password through. ` +
      `If this is unexpected, check the browser console for a CSP violation on ` +
      `api.pwnedpasswords.com.`,
      detail,
    );
  }
}

/** Parse the HIBP range response, looking for our suffix. Each line is
 *  `<35-char hex suffix>:<count>` (with optional CR). Both inputs are
 *  already uppercase (sha1Hex returns uppercase, HIBP serves uppercase)
 *  so a direct comparison suffices. Returns the count if matched, else null. */
function findSuffix(body: string, suffix: string): number | null {
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    if (line.slice(0, colon) === suffix) {
      const n = Number.parseInt(line.slice(colon + 1).trim(), 10);
      return Number.isFinite(n) ? n : 1;
    }
  }
  return null;
}

async function sha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/** UI message for a blocked breached-password attempt. Centralized so the
 *  three surfaces (signup, reset, accept-invitation) stay consistent. */
export function pwnedPasswordMessage(count: number): string {
  const formatted = count.toLocaleString();
  return `This password has appeared in ${formatted} known data breach${
    count === 1 ? "" : "es"
  }. Please choose a different one.`;
}
