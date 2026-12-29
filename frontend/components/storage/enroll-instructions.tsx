"use client";

import { useState } from "react";
import type { AgentInstallerRelease } from "@/lib/api";
import type { InstallerReleases } from "./use-agent-management";
import { agentWebSocketUrl } from "@/lib/backend-url";
import { triggerBlobDownload } from "@/lib/download";
import {
  InstallerValueError,
  PLATFORM_LABELS,
  installerFilename,
  posixInstaller,
  windowsInstaller,
  type PlatformKey,
} from "./agent-installer-scripts";

// ============================================================================
// EnrollInstructions: download-button card shown after a token is generated.
// ============================================================================

const ALL_PLATFORMS: PlatformKey[] = [
  "darwin-arm64",
  "darwin-amd64",
  "linux-amd64",
  "linux-arm64",
  "windows-amd64",
];

/** The server already picks the newest stable build per os/arch
 *  (`GET /api/agents/installers`); keep the platforms this card offers. */
function byPlatform(releases: AgentInstallerRelease[]): Partial<Record<PlatformKey, AgentInstallerRelease>> {
  const found: Partial<Record<PlatformKey, AgentInstallerRelease>> = {};
  for (const r of releases) {
    const key = `${r.os}-${r.arch}` as PlatformKey;
    if (ALL_PLATFORMS.includes(key)) found[key] = r;
  }
  return found;
}

function serverUrl(): string {
  // The /agent WebSocket lives on the BACKEND host. Next.js `rewrites()`
  // doesn't proxy WebSockets, so the agent connects directly to the
  // backend's public WS endpoint — bypassing the same-origin proxy that
  // browser API fetches use.
  //
  // `NEXT_PUBLIC_API_URL` is the public backend URL. Hosted Filestor
  // production also supports a fallback from frontend hosts
  // (filestor.com / www.filestor.com) to app.filestor.com; keep that
  // fallback shared with next.config.ts so API rewrites and generated
  // agent installers point at the same backend.
  return agentWebSocketUrl(process.env.NEXT_PUBLIC_API_URL);
}

export function EnrollInstructions({
  token,
  tunnelHostname,
  tunnelKey,
  releases,
  onCheckAgain,
}: {
  token: string;
  tunnelHostname: string;
  tunnelKey: string;
  releases: InstallerReleases;
  /** Re-reads the installers, for a build published while the card is open. */
  onCheckAgain: () => void;
}) {
  const read = typeof releases === "object" ? releases : null;
  const latest = byPlatform(read?.verified ?? []);
  const refused = new Set(read?.refused ?? []);
  const server = serverUrl();
  const hasAnyRelease = Object.values(latest).some(Boolean) || refused.size > 0;
  const [refusal, setRefusal] = useState<string | null>(null);

  function downloadInstaller(rel: AgentInstallerRelease, platform: PlatformKey) {
    const isWindows = platform.startsWith("windows");
    const values = { release: rel, token, server, tunnelHostname, tunnelKey };
    let content: string;
    try {
      content = isWindows ? windowsInstaller(values) : posixInstaller(values);
    } catch (err) {
      if (!(err instanceof InstallerValueError)) throw err;
      setRefusal(err.message);
      return;
    }
    setRefusal(null);
    const filename = installerFilename(platform);
    const mime = isWindows ? "application/bat" : "application/x-sh";
    const blob = new Blob([content], { type: `${mime};charset=utf-8` });
    triggerBlobDownload(blob, filename);
  }

  return (
    <div className="mt-3 rounded-[var(--radius-panel)] border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
      <div className="font-medium">Enrollment ready — send the customer this installer</div>
      <p className="mt-1 text-xs text-blue-800">
        Each installer downloads the signed agent binary, verifies it, and enrolls automatically.
        macOS opens <code className="rounded bg-white/60 px-1 font-mono">.command</code> files in
        Terminal on double-click. Windows opens <code className="rounded bg-white/60 px-1 font-mono">.bat</code>
        files in Command Prompt on double-click. Linux users open Terminal and run the script.
      </p>

      {releases === "loading" ? (
        <div className="mt-3 text-xs text-blue-800">Loading installers…</div>
      ) : releases === "failed" ? (
        <div className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Couldn't load the agent installers. Choose <strong>Check again</strong> to retry.
        </div>
      ) : releases === "unconfigured" ? (
        <div className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Installers are unavailable: this Filestor app has no agent release signing key to verify builds
          with. Your Filestor server's operator sets it.
        </div>
      ) : !hasAnyRelease ? (
        <div className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          No agent builds published yet. Your Filestor server's operator publishes them. Once a build
          for your OS is published, choose <strong>Check again</strong>.
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {ALL_PLATFORMS.map((p) => {
            const rel = latest[p];
            const disabled = !rel;
            return (
              <button
                key={p}
                type="button"
                disabled={disabled}
                onClick={() => rel && downloadInstaller(rel, p)}
                className={`inline-flex items-center justify-between gap-2 rounded-[var(--radius-button)] border px-3 py-2 text-sm transition-colors ${
                  disabled
                    ? "cursor-not-allowed border-border-subtle bg-white/40 text-text-muted"
                    : "border-blue-300 bg-white/70 text-blue-900 hover:bg-white"
                }`}
              >
                <span>
                  Download installer · <strong>{PLATFORM_LABELS[p]}</strong>
                </span>
                <span className="text-xs text-blue-700">
                  {rel ? `v${rel.version}` : refused.has(p) ? "signature check failed" : "no build yet"}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {refusal && (
        <div role="alert" className="mt-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {refusal}
        </div>
      )}

      {releases !== "loading" && releases !== "unconfigured" && (
        <button
          type="button"
          onClick={onCheckAgain}
          className="mt-2 text-xs text-blue-800 underline hover:text-blue-900"
        >
          Check again
        </button>
      )}

      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-blue-800 hover:underline">
          Show enrollment token (for advanced setups)
        </summary>
        <code className="mt-2 block break-all rounded bg-white/60 p-2 font-mono text-xs">{token}</code>
      </details>
    </div>
  );
}
