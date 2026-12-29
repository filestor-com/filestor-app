/**
 * Parse Set-Cookie headers into a single Cookie request header value.
 * Strips attributes (Path, HttpOnly, etc.) — keeps only "name=value" pairs.
 * When the same cookie name appears multiple times (e.g., session rotation),
 * the last value wins so stale values are not forwarded.
 */
export function parseCookieNameValues(setCookieHeaders: string[]): string {
  const map = new Map<string, string>();
  for (const header of setCookieHeaders) {
    const nameValue = header.split(";")[0].trim();
    const eqIdx = nameValue.indexOf("=");
    if (eqIdx === -1) continue;
    const name = nameValue.substring(0, eqIdx);
    map.set(name, nameValue);
  }
  return Array.from(map.values()).join("; ");
}

/** Read one request-cookie value without mistaking `=` inside the value for
 * a delimiter. Malformed percent escapes are treated as an absent cookie. */
export function cookieValue(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1));
    } catch {
      return null;
    }
  }
  return null;
}
