// The agent release manifest the release workflow prints (FIX-86,
// docs/design/fix-86-agent-release-automation.md; written by
// `filestor-release-sign manifest`, agent/cmd/filestor-release-sign/manifest.go).
// Each row is one signed release envelope, exactly a publish body without
// release notes. Parsing checks only the shape: the signature check
// (agent-release-envelope.ts) and the backend's publish rules decide the rest.
// Pure: no API or React import.
import type { AgentInstallerRelease } from "@filestor/shared/agent-installers";

export const RELEASE_MANIFEST_FORMAT = "filestor-agent-release-manifest-v1";
/** More rows than any one release ships (six today). */
const MAXIMUM_ROWS = 24;

export type ParsedReleaseManifest = { releases: AgentInstallerRelease[] } | { error: string };

const STRING_FIELDS = ["version", "os", "arch", "channel", "url", "sha256", "ed25519Signature"] as const;

/** The manifest's releases, or why the text is not a manifest. */
export function parseReleaseManifest(text: string): ParsedReleaseManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "This isn't JSON. Paste the manifest from the release run's summary." };
  }
  const manifest = parsed as { format?: unknown; releases?: unknown } | null;
  if (!manifest || typeof manifest !== "object" || manifest.format !== RELEASE_MANIFEST_FORMAT) {
    return { error: `This isn't a release manifest (format ${RELEASE_MANIFEST_FORMAT}).` };
  }
  if (!Array.isArray(manifest.releases) || manifest.releases.length === 0 || manifest.releases.length > MAXIMUM_ROWS) {
    return { error: "The manifest lists no releases." };
  }
  const releases: AgentInstallerRelease[] = [];
  for (const [index, row] of manifest.releases.entries()) {
    const fields = row as Record<string, unknown> | null;
    if (!fields || typeof fields !== "object" || STRING_FIELDS.some((key) => typeof fields[key] !== "string") || typeof fields.mandatory !== "boolean") {
      return { error: `Release ${index + 1} is incomplete.` };
    }
    releases.push({
      version: fields.version as string, os: fields.os as string, arch: fields.arch as string,
      channel: fields.channel as string, url: fields.url as string, sha256: fields.sha256 as string,
      mandatory: fields.mandatory, ed25519Signature: fields.ed25519Signature as string,
    });
  }
  const targets = new Set(releases.map(releaseTarget));
  if (targets.size !== releases.length) return { error: "The manifest lists a release twice." };
  return { releases };
}

/** What makes a release distinct in the catalog: an agent asks for the
 *  newest of its channel, OS and architecture. */
export function releaseTarget(release: Pick<AgentInstallerRelease, "version" | "channel" | "os" | "arch">): string {
  return `${release.version} ${release.channel} ${release.os}/${release.arch}`;
}
