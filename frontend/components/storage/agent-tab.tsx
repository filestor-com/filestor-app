"use client";

import { useState } from "react";
import type { StorageAgent } from "@/lib/api";
import { useAgentManagement, type AgentTabUpdate } from "./use-agent-management";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { AgentTunnelDialog } from "@/components/storage/agent-tunnel-dialog";
import { EnrollInstructions } from "@/components/storage/enroll-instructions";

// ============================================================================
// Agent tab: a self-contained pane that handles enrolling agents, listing /
// removing them, configuring per-agent update channel + auto-update, and
// attaching a running agent as a storage root via an inline per-row form.
// ============================================================================

export type { AgentTabUpdate } from "./use-agent-management";

interface AgentTabProps {
  active: boolean;
  agents: StorageAgent[];
  onChange: (update: AgentTabUpdate) => void;
}

export function AgentTab({ active, agents, onChange }: AgentTabProps) {
  const {
    agentName, setAgentName, agentTunnelHostname, setAgentTunnelHostname, enrollToken, releases,
    attaching, setAttaching, busy, refreshAgents, loadInstallers, handleEnrollAgent,
    handleDeleteAgent, handleAttachRoot, toggleAttach
  } = useAgentManagement(onChange);
  const [tunnelDialogAgentId, setTunnelDialogAgentId] = useState<string | null>(null);

  return (
    <div className={`${active ? "" : "hidden"} mt-4 grid gap-4`} aria-hidden={!active}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-text-primary">Enrolled agents</h3>
        <span className="rounded-full bg-bg-hover px-3 py-1 text-xs text-text-secondary">
          {agents.length} enrolled
        </span>
      </div>

      <div className="space-y-3">
        {agents.length > 0 ? (
          agents.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-text-primary">{a.name}</span>
                  {/* Status in words, toned by the theme tokens (§ 3.2): the amber
                      warning tone for an enrollment not yet completed. */}
                  <Badge tone={a.hasPendingEnrollment ? "warning" : a.online ? "success" : "neutral"}>
                    {a.hasPendingEnrollment ? "Pending enrollment" : a.online ? "Online" : "Offline"}
                  </Badge>
                  {a.currentVersion && (
                    <Badge>
                      v{a.currentVersion} {a.currentOs}/{a.currentArch}
                    </Badge>
                  )}
                  {/* The tunnel is mandatory (docs/design/agent-tunnel-mandatory.md);
                      an agent without one (enrolled before the rule, or disabled as
                      an emergency fallback) is flagged so an admin restores it. */}
                  {a.tunnelHostname ? (
                    <Badge tone="accent" title={`Direct downloads via ${a.tunnelHostname}`}>
                      Direct downloads
                    </Badge>
                  ) : (
                    <Badge tone="warning" title="Downloads from this agent stream through the Filestor backend until a tunnel is enabled.">
                      No tunnel
                    </Badge>
                  )}
                </div>
                <div className="mt-1 truncate text-xs text-text-muted">
                  {a.id}
                  {a.lastUpdateCheckAt && <> · checked {formatDateTime(a.lastUpdateCheckAt)}</>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className="rounded-full bg-bg-hover px-2 py-0.5 text-xs text-text-secondary"
                  title="Set in the agent's own config (--update-channel / --auto-update at enrollment); reported when it connects"
                  aria-label={`Update policy for ${a.name}`}
                >
                  {a.reportedUpdateChannel ?? "channel unknown"}
                  {" · "}
                  {a.reportedAutoUpdate === null ? "auto-update unknown" : a.reportedAutoUpdate ? "auto-update on" : "auto-update off"}
                </span>
                <button
                  type="button"
                  onClick={() => toggleAttach(a.id)}
                  disabled={a.hasPendingEnrollment}
                  className="rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
                >
                  {attaching[a.id] ? "Cancel" : "Attach as root"}
                </button>
                <button
                  type="button"
                  onClick={() => setTunnelDialogAgentId(a.id)}
                  disabled={a.hasPendingEnrollment}
                  className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-secondary hover:bg-bg-hover disabled:opacity-60"
                >
                  Tunnel
                </button>
                <button
                  type="button"
                  onClick={() => { void handleDeleteAgent(a.id); }}
                  disabled={busy === `delete-agent-${a.id}`}
                  className="rounded-[var(--radius-button)] border border-red-500/40 px-3 py-1.5 text-xs font-medium text-danger hover:bg-red-500/5 disabled:opacity-60"
                >
                  {busy === `delete-agent-${a.id}` ? "Removing..." : "Remove"}
                </button>
              </div>
              {attaching[a.id] && (
                <div className="basis-full">
                  <div className="mt-3 grid gap-2 rounded-[var(--radius-panel)] border border-blue-200 bg-blue-50/40 p-3 text-xs sm:grid-cols-[1fr_2fr_auto] sm:items-end">
                    <label className="block text-blue-900">
                      <span className="mb-1 block">Root name</span>
                      <input
                        type="text"
                        value={attaching[a.id].name}
                        onChange={(e) =>
                          setAttaching((prev) => ({ ...prev, [a.id]: { ...prev[a.id], name: e.target.value } }))
                        }
                        placeholder="Alice's Documents"
                        className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 text-sm text-text-primary outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-blue-900">
                      <span className="mb-1 block">Root path on agent (absolute)</span>
                      <input
                        type="text"
                        value={attaching[a.id].rootPath}
                        onChange={(e) =>
                          setAttaching((prev) => ({ ...prev, [a.id]: { ...prev[a.id], rootPath: e.target.value } }))
                        }
                        placeholder="/home/customer/Documents"
                        className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 font-mono text-xs text-text-primary outline-none focus:border-accent"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => { void handleAttachRoot(a.id); }}
                      disabled={busy === `attach-${a.id}`}
                      className="self-end rounded-[var(--radius-button)] border border-blue-300 bg-white/70 px-3 py-1.5 text-xs font-medium text-blue-900 hover:bg-white disabled:opacity-60"
                    >
                      {busy === `attach-${a.id}` ? "Attaching…" : "Attach"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        ) : (
          <div className="rounded-[var(--radius-panel)] border border-dashed border-border bg-bg-primary px-4 py-5 text-sm text-text-secondary">
            No agents enrolled yet.
          </div>
        )}
      </div>

      <div className="grid gap-3 border-t border-border-subtle pt-4 sm:grid-cols-2">
        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">Agent name</span>
          <input
            type="text"
            value={agentName}
            onChange={(event) => setAgentName(event.target.value)}
            placeholder="Alice's laptop"
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          />
        </label>
        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">Cloudflare Tunnel hostname</span>
          <input
            type="text"
            value={agentTunnelHostname}
            onChange={(event) => setAgentTunnelHostname(event.target.value)}
            placeholder="agent-1.example.com"
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          />
        </label>
      </div>
      <div className="-mt-2 rounded-[var(--radius-panel)] border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <strong>Cloudflare Tunnel is required.</strong>{" "}
        Filestor routes file downloads from agents through your tunnel so backend bandwidth stays
        flat. Set up <code className="font-mono">cloudflared</code> on the agent host and pick a
        DNS hostname that routes to <code className="font-mono">http://127.0.0.1:8443</code>. See{" "}
        <a href="/docs/agents/tunnel" className="underline">the tunnel guide</a> for the 5-minute walkthrough.
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => { void handleEnrollAgent(); }}
          disabled={busy === "enroll-agent"}
          className="rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
        >
          {busy === "enroll-agent" ? "Generating..." : "Generate enrollment token"}
        </button>
      </div>

      {enrollToken && (
        <EnrollInstructions
          token={enrollToken.token}
          tunnelHostname={enrollToken.tunnelHostname}
          tunnelKey={enrollToken.tunnelKey}
          releases={releases}
          onCheckAgain={() => { void loadInstallers(); }}
        />
      )}
      <AgentTunnelDialog
        open={active && tunnelDialogAgentId !== null}
        agent={agents.find((agent) => agent.id === tunnelDialogAgentId) ?? null}
        onClose={() => setTunnelDialogAgentId(null)}
        onSaved={refreshAgents}
      />
    </div>
  );
}
