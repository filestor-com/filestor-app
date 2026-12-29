/**
 * Outbound-request host policy (SSRF containment).
 *
 * Tenant-supplied object-storage endpoints (R2/S3 roots) are the
 * admin-chosen hostnames the backend dials. They must stay off loopback,
 * link-local, private and reserved space, so a storage root can't be pointed
 * at the instance metadata service or a neighbouring container.
 *
 * `isDisallowedHost` is the address/name policy. It is applied twice:
 *
 * - at root creation, on the literal endpoint hostname (root.service.ts);
 * - at DIAL time, on every address a connection is about to use, by the
 *   pinned egress agent (`PublicHttpsEgress`, security/public-egress.ts). That
 *   agent resolves the name exactly once per connection and hands only the
 *   validated addresses to the socket, so a name that is re-pointed after
 *   creation (DNS rebinding) is refused instead of dialed. See
 *   docs/design/security-object-storage-egress.md.
 */

/**
 * True when `hostname` is a literal address (or a name) that outbound
 * requests must never target. Names that aren't obviously local (anything but
 * `localhost` / cloud metadata aliases) pass here and are caught when their
 * resolved addresses are checked at dial time (`PublicHttpsEgress`).
 */
export function isDisallowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[/, "").replace(/]$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "metadata.google.internal" || host === "metadata") return true;

  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split(".").map((s) => Number(s));
    if (parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 0) return true;
    const c = parts[2];
    // IETF protocol assignments (192.0.0/24) and the documentation nets.
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    // Benchmarking (198.18/15).
    if (a === 198 && (b === 18 || b === 19)) return true;
    // Multicast (224/4), reserved (240/4) and limited broadcast.
    if (a >= 224) return true;
    return false;
  }

  if (host.includes(":")) {
    // Allowlist, not denylist: only global unicast (2000::/3) is ever
    // public. Everything outside it — `::/8` (unspecified, loopback,
    // IPv4-mapped/compatible, and unallocated short forms like `fc::1`,
    // which is 0x00fc, not fc00::/7), NAT64 64:ff9b::/96, unique-local
    // fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast
    // ff00::/8 — is non-global or routable only inside the backend's
    // network. Prefixes are compared on the numeric hextet, never its
    // spelling.
    const hextets = host.split(":");
    const first = hextets[0] === "" ? 0 : parseInt(hextets[0], 16);
    const second = hextets[1] === undefined || hextets[1] === "" ? 0 : parseInt(hextets[1], 16);
    if (Number.isNaN(first) || Number.isNaN(second)) return true;
    if ((first & 0xe000) !== 0x2000) return true;
    // Special-purpose space inside 2000::/3: the IANA 2001::/23 block
    // (Teredo, benchmarking, ORCHID, …), documentation 2001:db8::/32, and
    // 6to4 2002::/16. Teredo and 6to4 embed an IPv4 address that a relay
    // can route to private v4 space.
    if (first === 0x2001 && (second < 0x0200 || second === 0x0db8)) return true;
    if (first === 0x2002) return true;
    // The allowlist above also covers the forms that once slipped past a
    // prefix denylist: `new URL("https://[::127.0.0.1]/")` normalizes to
    // `[::7f00:1]` (first hextet 0), and NAT64 `64:ff9b::7f00:1` (0x0064)
    // reaches 127.0.0.1 of the v4 side on a NAT64 network.
    return false;
  }

  return false;
}
