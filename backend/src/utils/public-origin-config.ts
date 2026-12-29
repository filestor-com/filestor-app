// Production public origins (FIX-75, docs/design/fix-75-production-public-urls.md).
// APP_URL is the frontend origin in every emailed link (invitations, password
// resets, verification), share and publish links, and the CORS and Better
// Auth trusted origins; BETTER_AUTH_URL is the OAuth callback base and the
// backend origin; APP_TRUSTED_ORIGINS adds frontend aliases to the trusted
// origins. Unset, they default to http://localhost, and a malformed alias was
// silently dropped, so a production backend could mail bearer links over
// plain HTTP or to the recipient's own machine. In production each must be an
// https origin, with no path, query or credentials, on a host that is not
// loopback or unspecified. Leaf module: reads only the env it is given.
import { isIP } from "node:net";

type Env = Readonly<Record<string, string | undefined>>;

const IPV4_LOOPBACK = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** `localhost`, `*.localhost`, a loopback IP, or an unspecified address.
 *  `host` is a WHATWG URL hostname (IPv6 in brackets). */
export function isLoopbackOrUnspecifiedHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (name === "localhost" || name.endsWith(".localhost")) return true;
  if (IPV4_LOOPBACK.test(name) || name === "0.0.0.0") return true;
  const v6 = name.startsWith("[") && name.endsWith("]") ? name.slice(1, -1) : name;
  if (isIP(v6) !== 6) return false;
  // The WHATWG parser already compresses IPv6; IPv4-mapped forms come out as
  // ::ffff:XXXX:XXXX.
  if (v6 === "::1" || v6 === "::") return true;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (!mapped) return false;
  const high = parseInt(mapped[1]!, 16);
  return high >> 8 === 127 || (high === 0 && parseInt(mapped[2]!, 16) === 0);
}

/** Why `value` is not a production public origin, or null when it is. */
function originProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "is not a URL";
  }
  if (url.protocol !== "https:") return "must use https";
  if (url.username || url.password) return "must not contain credentials";
  if (url.pathname !== "/" || url.search || url.hash || value.includes("?") || value.includes("#")) {
    return "must be an origin with no path, query or fragment";
  }
  if (isLoopbackOrUnspecifiedHost(url.hostname)) return "must not be a loopback or unspecified host";
  return null;
}

/** The first production public-origin problem as a boot error message, or
 *  null when the configuration is acceptable (always, outside production). */
export function productionPublicOriginError(env: Env): string | null {
  if (env.NODE_ENV !== "production") return null;
  for (const name of ["APP_URL", "BETTER_AUTH_URL"] as const) {
    const value = env[name]?.trim();
    if (!value) return `${name} must be set in production to the public https origin (for example https://filestor.example.com)`;
    const problem = originProblem(value);
    if (problem) return `${name} ${problem} in production; got ${JSON.stringify(redact(value))}`;
  }
  for (const entry of (env.APP_TRUSTED_ORIGINS ?? "").split(",")) {
    const value = entry.trim();
    if (!value) continue;
    const problem = originProblem(value);
    if (problem) return `APP_TRUSTED_ORIGINS entry ${problem} in production; got ${JSON.stringify(redact(value))}`;
  }
  return null;
}

/** Boot gate: throws the first problem in production. */
export function assertProductionPublicOrigins(env: Env = process.env): void {
  const error = productionPublicOriginError(env);
  if (error) throw new Error(error);
}

/** The value for an error message, without userinfo. */
function redact(value: string): string {
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return value;
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return value.replace(/\/\/[^/@]*@/, "//");
  }
}
