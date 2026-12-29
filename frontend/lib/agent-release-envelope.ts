// Agent release envelope verification in the browser (FIX-76,
// docs/design/fix-76-installer-release-signature.md). An enrollment installer
// downloads the URL and checks the SHA-256 the release catalog serves, so the
// catalog alone decided what code a customer's machine ran. The operator's
// Ed25519 release key signs a canonical envelope of every release (version,
// os, arch, channel, url, sha256, mandatory; SEC-18,
// agent/internal/updater/envelope.go). The browser verifies that signature
// against the keys built into the frontend (NEXT_PUBLIC_AGENT_RELEASE_PUBLIC_KEYS,
// the same keys as the agent's publicKeyBase64) before an installer is
// offered; the installer then binds the bytes through the signed SHA-256.
// Pure: no API or React import.
import type { AgentInstallerRelease } from "@filestor/shared/agent-installers";

const ENVELOPE_DOMAIN = "filestor-agent-release-v1";
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA256 = /^[0-9a-f]{64}$/;
const OS = new Set(["linux", "darwin", "windows"]);
const ARCH = new Set(["amd64", "arm64"]);
/** C0 and C1 controls, as the agent's hasControl. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
/** ECMAScript String.prototype.trim's set, which the backend trims channels with. */
const TRIMMED = (value: string) => value.trim() === value;

/** The canonical bytes the release key signs, or null for an envelope the
 *  agent's Validate would refuse (so it can never verify here either). */
export function canonicalEnvelope(release: AgentInstallerRelease): Uint8Array | null {
  const { version, os, arch, channel, url, sha256, mandatory } = release;
  if (typeof version !== "string" || !SEMVER.test(version)) return null;
  if (!OS.has(os) || !ARCH.has(arch)) return null;
  if (typeof channel !== "string" || channel === "" || new TextEncoder().encode(channel).length > 64 || CONTROL.test(channel) || !TRIMMED(channel)) return null;
  if (typeof url !== "string" || url === "" || new TextEncoder().encode(url).length > 512 || CONTROL.test(url) || /[ \t]/.test(url)) return null;
  if (typeof sha256 !== "string" || !SHA256.test(sha256)) return null;
  if (typeof mandatory !== "boolean") return null;
  const text = [
    ENVELOPE_DOMAIN,
    `version=${version}`,
    `os=${os}`,
    `arch=${arch}`,
    `channel=${channel}`,
    `url=${url}`,
    `sha256=${sha256}`,
    `mandatory=${mandatory}`,
  ].join("\n") + "\n";
  return new TextEncoder().encode(text);
}

/** Standard or URL-safe base64, padded or not (the agent's decodeBase64Loose). */
function decodeBase64Loose(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return null;
  const standard = value.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (standard.length % 4 === 1) return null;
  try {
    const binary = atob(standard + "=".repeat((4 - (standard.length % 4)) % 4));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The release keys from their build-time setting: comma-separated base64
 *  Ed25519 public keys (32 bytes each). Null when unset or when any entry is
 *  malformed, so a typo never quietly drops a key. */
export function parseReleaseKeys(raw: string | undefined): Uint8Array[] | null {
  const entries = (raw ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) return null;
  const keys: Uint8Array[] = [];
  for (const entry of entries) {
    const key = decodeBase64Loose(entry);
    if (!key || key.length !== 32) return null;
    keys.push(key);
  }
  return keys;
}

/** Whether `release`'s signature verifies against any of `keys`. False on
 *  any malformed field, signature or key, and when the browser has no
 *  WebCrypto Ed25519. */
export async function verifyReleaseSignature(release: AgentInstallerRelease, keys: readonly Uint8Array[]): Promise<boolean> {
  const message = canonicalEnvelope(release);
  const signature = typeof release.ed25519Signature === "string" ? decodeBase64Loose(release.ed25519Signature) : null;
  if (!message || !signature || signature.length !== 64) return false;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return false;
  for (const raw of keys) {
    try {
      const key = await subtle.importKey("raw", raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
      if (await subtle.verify({ name: "Ed25519" }, key, signature as BufferSource, message as BufferSource)) return true;
    } catch {
      // No Ed25519 in this browser, or a key it refuses: not verified.
    }
  }
  return false;
}
