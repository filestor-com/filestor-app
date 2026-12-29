"use client";

import { useEffect, useId, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import type { StorageAgent } from "@/lib/api";
import { useAgentTunnel } from "./use-agent-tunnel";

interface AgentTunnelDialogProps {
  open: boolean;
  agent: StorageAgent | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

/**
 * Per-agent tunnel handoff modal. Lets an admin set a tunnel hostname and
 * generate a signing key, or rotate an existing one. The signing key is
 * displayed exactly ONCE — the admin must copy it into the agent's config via
 * `filestor-agent configure-tunnel --key …`.
 *
 * The tunnel is mandatory (docs/design/agent-tunnel-mandatory.md). Disable
 * stays as an emergency fallback behind a confirmation that says download
 * bandwidth goes back through the backend.
 */
export function AgentTunnelDialog({ open, agent, onClose, onSaved }: AgentTunnelDialogProps) {
  const [hostname, setHostname] = useState("");
  const [confirmingDisable, setConfirmingDisable] = useState(false);
  const disableTitleId = useId();
  const { busy, error, issuedKey, issuedHostname, tunnelConfigured, run, cancel } = useAgentTunnel(open, agent, onSaved);

  useEffect(() => {
    if (open && agent) setHostname(agent.tunnelHostname ?? "");
    setConfirmingDisable(false);
    // Preserve edits when the same agent refreshes after a mutation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, agent?.id]);

  function reset(): void {
    setHostname(agent?.tunnelHostname ?? "");
    setConfirmingDisable(false);
    cancel();
  }

  return (
    <Dialog open={open} onClose={() => { reset(); onClose(); }} title={agent ? `Configure tunnel — ${agent.name}` : "Configure tunnel"}>
      <div className="grid gap-4 text-sm">
        <div className="text-text-secondary">
          Every Local Drive Agent needs a Cloudflare Tunnel: downloads of files from this
          agent go directly from the customer's machine through it, so Filestor's backend
          doesn't proxy the bytes. See <a href="/docs/agents/tunnel" className="text-blue-600 underline">the setup guide</a>.
        </div>

        {agent && !tunnelConfigured && (
          <div className="rounded-[var(--radius-input)] border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>This agent has no tunnel.</strong>{" "}
            Its downloads stream through the Filestor backend until you enable one here and
            run <code className="font-mono">filestor-agent configure-tunnel</code> on the agent host.
          </div>
        )}

        <label className="block text-text-secondary">
          <span className="mb-1 block">Tunnel hostname</span>
          <input
            type="text"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            placeholder="agent-1.example.com"
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <span className="mt-1 block text-xs text-text-muted">
            The cloudflared public hostname routing to this agent's local HTTP server.
            Must be a DNS name (e.g. <code className="font-mono">agent-1.example.com</code>) —
            raw IPs and <code className="font-mono">host:port</code> aren't accepted.
          </span>
        </label>

        <div className="rounded-[var(--radius-input)] border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <strong>CORS needed for in-app file viewing.</strong>{" "}
          Direct downloads, <code className="font-mono">&lt;img&gt;</code>, and{" "}
          <code className="font-mono">&lt;video&gt;</code> work without CORS — the browser
          follows the redirect natively. The file viewer dialog uses{" "}
          <code className="font-mono">fetch().blob()</code>, which requires cloudflared to add{" "}
          <code className="font-mono">Access-Control-Allow-Origin</code> for this app's origin.
          See <a href="/docs/agents/tunnel#troubleshooting" className="underline">the setup guide</a>.
        </div>

        {issuedKey && (
          <div className="rounded-[var(--radius-input)] border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>Copy this signing key now — it won't be shown again.</strong>
            <pre className="mt-1 overflow-x-auto rounded bg-white p-2 font-mono text-xs">{issuedKey}</pre>
            <div className="mt-2">On the agent host, run:</div>
            <pre className="mt-1 overflow-x-auto rounded bg-white p-2 font-mono text-xs">{`filestor-agent configure-tunnel \\\n  --hostname ${issuedHostname} \\\n  --key ${issuedKey}`}</pre>
            <div className="mt-2">Then restart the agent.</div>
          </div>
        )}

        {confirmingDisable && tunnelConfigured && (
          <div
            role="group"
            aria-labelledby={disableTitleId}
            className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-xs text-text-secondary"
          >
            <strong id={disableTitleId} className="text-danger">Disable this agent's tunnel?</strong>
            <p className="mt-1">
              Use this only as an emergency fallback, for example when the tunnel is down or its
              hostname is no longer under your control. Until a tunnel is enabled again, every
              download from this agent streams through the Filestor backend, so its bandwidth goes
              back through the backend. The signing key is deleted: re-enabling issues a new key
              that you must configure on the agent host.
            </p>
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmingDisable(false)}
                disabled={busy}
                className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover disabled:opacity-60"
              >
                Keep tunnel
              </button>
              <button
                type="button"
                onClick={() => { setConfirmingDisable(false); void run("disable", hostname); }}
                disabled={busy}
                className="rounded-[var(--radius-button)] border border-red-500/40 px-3 py-1.5 text-sm text-danger hover:bg-red-500/5 disabled:opacity-60"
              >
                Disable tunnel
              </button>
            </div>
          </div>
        )}

        {error && <div className="text-xs text-red-600">{error}</div>}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => { reset(); onClose(); }}
            className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
          >
            Close
          </button>
          {/* While the disable confirmation is open it is the only pending
              choice: no other tunnel mutation can run and leave it stale. */}
          {!confirmingDisable && (
            <>
              {tunnelConfigured && (
                <button
                  type="button"
                  onClick={() => setConfirmingDisable(true)}
                  disabled={busy}
                  className="rounded-[var(--radius-button)] border border-red-500/40 px-3 py-1.5 text-sm text-danger hover:bg-red-500/5 disabled:opacity-60"
                >
                  {busy ? "..." : "Disable…"}
                </button>
              )}
              {tunnelConfigured && (
                <button
                  type="button"
                  onClick={() => { void run("rotate", hostname); }}
                  disabled={busy || !hostname.trim()}
                  className="rounded-[var(--radius-button)] border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm text-amber-800 hover:bg-amber-100 disabled:opacity-60"
                >
                  {busy ? "..." : "Rotate key"}
                </button>
              )}
              <button
                type="button"
                onClick={() => { void run("enable", hostname); }}
                disabled={busy || !hostname.trim()}
                className="rounded-[var(--radius-button)] bg-accent px-4 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? "..." : tunnelConfigured ? "Update" : "Enable"}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
