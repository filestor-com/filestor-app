// AgentReleasePresenter — maps the agent-facing update check onto the
// manifest wire shape the filestor-agent parses. The release payload is
// deliberately a subset: the agent needs only what it downloads and
// verifies, not the catalog id/channel/os/arch/publishedAt.
import type { AgentInstallerRelease } from "@filestor/shared/agent-installers";
import type { UpdateCheckResult } from "../../services/agent-release.service";
import type { AgentRelease } from "../../types";

export type UpdateManifestDto =
  | { hasUpdate: false; channel: string }
  | {
      hasUpdate: boolean;
      channel: string;
      release: {
        version: string;
        url: string;
        sha256: string;
        ed25519Signature: string;
        mandatory: boolean;
        releaseNotes: string | null;
      } | null;
    };

export function toUpdateManifest(result: UpdateCheckResult): UpdateManifestDto {
  const { latest, hasUpdate, channel } = result;
  // No release on the channel: the bare shape, no release key. There is no
  // autoUpdate field: the agent decides that itself (SEC-18b).
  if (!latest) return { hasUpdate: false, channel };
  return {
    hasUpdate,
    channel,
    release: hasUpdate
      ? {
          version: latest.version,
          url: latest.url,
          sha256: latest.sha256,
          ed25519Signature: latest.ed25519Signature,
          mandatory: latest.mandatory,
          releaseNotes: latest.releaseNotes,
        }
      : null,
  };
}

/** `GET /api/agents/installers` (FIX-3): the signed release envelope a
 *  generated installer downloads and the browser verifies (FIX-76) — never
 *  the notes or catalog id. */
export function toInstallerRelease(release: AgentRelease): AgentInstallerRelease {
  return {
    os: release.os, arch: release.arch, version: release.version, channel: release.channel,
    url: release.url, sha256: release.sha256, mandatory: release.mandatory, ed25519Signature: release.ed25519Signature,
  };
}
