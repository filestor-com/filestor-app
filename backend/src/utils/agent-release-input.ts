/** K/1 release-input rules (docs/design/api-token-platform-authority.md §6.2,
 *  §6.3, decisions 8, 22, 26, 28, 31, 32 and 33). One pure module decides
 *  what a release publish or delete accepts, for sessions and API tokens
 *  alike: `AgentReleaseService` refuses with the first failing message, and
 *  the approval-display presenter derives `acceptable`, the parsed URL host
 *  and port from the very same functions, so a display can never call an
 *  input acceptable that the handler refuses, or the reverse.
 *  Leaf module: no service, repository or configuration import. */
import { hasSafeSemverIdentifiers, isSemver } from "@filestor/shared/semver";

export const RELEASE_OS = Object.freeze(["linux", "darwin", "windows"] as const);
export const RELEASE_ARCH = Object.freeze(["amd64", "arm64"] as const);
export const RELEASE_INPUT_LIMITS = Object.freeze({ versionChars: 64, channelBytes: 64, urlBytes: 512, notesBytes: 4096, idBytes: 4096 });

/** The exact `400 {"error": <message>}` texts (§10). The first eight existed
 *  before K/1 and are unchanged; the rest are the decision 28 additions. */
export const RELEASE_INPUT_MESSAGES = Object.freeze({
  version: "version must be semver (e.g. 1.2.3)",
  os: "os must be one of: linux, darwin, windows",
  arch: "arch must be one of: amd64, arm64",
  https: "url must be https://",
  sha256: "sha256 must be 64 hex characters",
  signatureAlphabet: "ed25519Signature must be base64 / base64url",
  versionLength: "version must be at most 64 characters",
  versionDigits: "version numbers must have at most 15 digits and no leading zeros",
  channel: "channel must be 1-64 bytes without control characters",
  urlLength: "url must be at most 512 bytes",
  urlGrammar: "url must be https:// with a plain host, an optional port without leading zeros, and a path of unreserved characters or %HH escapes",
  signatureLength: "ed25519Signature must decode to exactly 64 bytes",
  notes: "releaseNotes must be at most 4096 bytes",
  id: "id must be 1-4096 bytes without control characters",
});

/** The publish body exactly as the route validated it. */
export interface AgentReleaseInputFields {
  readonly version: string;
  readonly channel?: string;
  readonly os: string;
  readonly arch: string;
  readonly url: string;
  readonly sha256: string;
  readonly ed25519Signature: string;
  readonly mandatory?: boolean;
  readonly releaseNotes?: string;
}

const encoder = new TextEncoder();
export const utf8Bytes = (value: string): number => encoder.encode(value).length;
/** C0 and C1 controls (U+0000–U+001F, U+007F–U+009F). */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
export const hasControlCharacter = (value: string): boolean => CONTROL.test(value);

/** The stored channel for an input channel: `(channel || "stable").trim()`. */
export function effectiveReleaseChannel(channel: string | undefined): string {
  return (channel || "stable").trim();
}

/** The channel rule of `releaseInputError` for an already-effective
 *  channel: 1–64 bytes without control characters. Null when acceptable. */
export function releaseChannelError(channel: string): string | null {
  const bytes = utf8Bytes(channel);
  return bytes < 1 || bytes > RELEASE_INPUT_LIMITS.channelBytes || hasControlCharacter(channel) ? RELEASE_INPUT_MESSAGES.channel : null;
}

/** Decision 22's Go- and WHATWG-compatible grammar. Group 1 is the raw host,
 *  group 2 the raw port (never with a leading zero), group 3 the raw path and
 *  query (possibly empty). No userinfo, IPv6 literal, `#`, `\`, space or any
 *  character either parser would re-encode or reinterpret. */
const URL_GRAMMAR = /^https:\/\/([A-Za-z0-9.-]+)(?::([1-9][0-9]{0,4}))?((?:\/(?:[A-Za-z0-9._~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*)?)$/;
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const IPV4_OCTET = /^(?:0|[1-9][0-9]{0,2})$/;

/** A dotted-decimal IPv4 literal: four values 0–255 without leading zeros. */
function isIpv4Literal(host: string): boolean {
  const parts = host.split(".");
  return parts.length === 4 && parts.every(part => IPV4_OCTET.test(part) && Number(part) <= 255);
}

/** Decision 32 host structure: a canonical IPv4 literal, or a DNS name of
 *  1–63-character LDH labels without edge hyphens or empty labels, at most
 *  253 characters without one optional trailing dot. A name whose last label
 *  is all digits must be an IPv4 literal (WHATWG would parse it as one). */
function validHost(host: string): { ipLiteral: boolean } | null {
  if (isIpv4Literal(host)) return { ipLiteral: true };
  const name = host.endsWith(".") ? host.slice(0, -1) : host;
  if (name.length === 0 || name.length > 253) return null;
  const labels = name.split(".");
  if (!labels.every(label => LABEL.test(label))) return null;
  if (/^[0-9]+$/.test(labels[labels.length - 1]!)) return null;
  return { ipLiteral: false };
}

/** An accepted release URL, as the agent first contacts it. `host` comes only
 *  from the WHATWG parse (never from string slicing); `port` is null for the
 *  scheme default; `pathAndQuery` is the raw path and query, byte-identical in
 *  both parsers by the grammar. */
export interface ReleaseUrl {
  readonly host: string;
  readonly port: string | null;
  readonly pathAndQuery: string;
  readonly hostIsIpLiteral: boolean;
}

/** Decision 22: the grammar, the WHATWG parse and the normalized authority
 *  agreement. Null for every URL the two parsers could disagree on. */
export function parseReleaseUrl(raw: unknown): ReleaseUrl | null {
  if (typeof raw !== "string" || utf8Bytes(raw) > RELEASE_INPUT_LIMITS.urlBytes) return null;
  const match = URL_GRAMMAR.exec(raw);
  if (!match) return null;
  const [, rawHost, rawPort, pathAndQuery] = match as unknown as [string, string, string | undefined, string];
  const host = validHost(rawHost);
  if (!host) return null;
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return null; }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username !== "" || parsed.password !== "") return null;
  if (rawPort !== undefined && Number(rawPort) > 65535) return null;
  const port = rawPort === undefined || rawPort === "443" ? null : rawPort;
  // Normalized authorities: the host lowercased, 443 read as absent.
  const rawAuthority = rawHost.toLowerCase() + (port === null ? "" : `:${port}`);
  const parsedAuthority = parsed.hostname + (parsed.port === "" ? "" : `:${parsed.port}`);
  if (rawAuthority !== parsedAuthority) return null;
  return { host: parsed.hostname, port, pathAndQuery, hostIsIpLiteral: host.ipLiteral };
}

/** Decision 31: exactly the four canonical spellings of 64 bytes that the
 *  agent's `decodeBase64Loose` decodes to the same bytes. */
const SIGNATURE_FORMS = Object.freeze([
  { pattern: /^[A-Za-z0-9+/]{86}==$/, encoding: "base64" as const, padded: true },
  { pattern: /^[A-Za-z0-9+/]{86}$/, encoding: "base64" as const, padded: false },
  { pattern: /^[A-Za-z0-9_-]{86}==$/, encoding: "base64url" as const, padded: true },
  { pattern: /^[A-Za-z0-9_-]{86}$/, encoding: "base64url" as const, padded: false },
]);

/** The 64 signature bytes of a canonical signature, or null. Re-encoding the
 *  bytes in the matched form must reproduce the input exactly, so the 86th
 *  character leaves its unused low bits zero (one spelling per form). */
export function canonicalSignatureBytes(value: unknown): Uint8Array | null {
  if (typeof value !== "string") return null;
  const form = SIGNATURE_FORMS.find(candidate => candidate.pattern.test(value));
  if (!form) return null;
  const body = value.slice(0, 86);
  const bytes = Buffer.from(body, form.encoding);
  if (bytes.length !== 64) return null;
  const reencoded = bytes.toString(form.encoding).replace(/=+$/, "");
  if ((form.padded ? `${reencoded}==` : reencoded) !== value) return null;
  return new Uint8Array(bytes);
}

/** The first failing rule's message for a publish input, or null when the
 *  service would accept it. The order keeps every pre-K/1 message for the
 *  input that failed it before. */
export function releaseInputError(input: AgentReleaseInputFields): string | null {
  const messages = RELEASE_INPUT_MESSAGES;
  const version = input?.version;
  if (typeof version !== "string") return messages.version;
  if (version.length > RELEASE_INPUT_LIMITS.versionChars) return messages.versionLength;
  if (!isSemver(version)) return messages.version;
  if (!hasSafeSemverIdentifiers(version)) return messages.versionDigits;
  if (!(RELEASE_OS as readonly string[]).includes(input.os)) return messages.os;
  if (!(RELEASE_ARCH as readonly string[]).includes(input.arch)) return messages.arch;
  if (input.channel !== undefined && typeof input.channel !== "string") return messages.channel;
  if (releaseChannelError(effectiveReleaseChannel(input.channel)) !== null) return messages.channel;
  if (typeof input.url !== "string" || !/^https:\/\//.test(input.url)) return messages.https;
  if (utf8Bytes(input.url) > RELEASE_INPUT_LIMITS.urlBytes) return messages.urlLength;
  if (!parseReleaseUrl(input.url)) return messages.urlGrammar;
  if (typeof input.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(input.sha256)) return messages.sha256;
  if (typeof input.ed25519Signature !== "string" || !input.ed25519Signature || !/^[A-Za-z0-9+/=_-]+$/.test(input.ed25519Signature)) {
    return messages.signatureAlphabet;
  }
  if (!canonicalSignatureBytes(input.ed25519Signature)) return messages.signatureLength;
  if (input.releaseNotes !== undefined && input.releaseNotes !== null
    && (typeof input.releaseNotes !== "string" || utf8Bytes(input.releaseNotes) > RELEASE_INPUT_LIMITS.notesBytes)) return messages.notes;
  return null;
}

/** Decision 33: a release ID is 1–4096 UTF-8 bytes without control
 *  characters, for both principals. Null when acceptable. */
export function releaseIdError(id: unknown): string | null {
  if (typeof id !== "string") return RELEASE_INPUT_MESSAGES.id;
  const bytes = utf8Bytes(id);
  return bytes < 1 || bytes > RELEASE_INPUT_LIMITS.idBytes || hasControlCharacter(id) ? RELEASE_INPUT_MESSAGES.id : null;
}
