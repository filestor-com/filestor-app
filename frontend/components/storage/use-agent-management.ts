import { useEffect, useRef, useState } from "react";
import type { AgentInstallerRelease, StorageAgent, StorageRoot } from "@/lib/api";
import { useAgentActions, useRefreshWorkspaceRoots, useRootActions } from "@/lib/hooks";
import { parseReleaseKeys, verifyReleaseSignature } from "@/lib/agent-release-envelope";

export type AgentTabUpdate = {
  agents?: StorageAgent[];
  roots?: StorageRoot[];
  error?: string;
};

/** The enrollment card's installer builds once read: those whose release
 *  signature verified, and the platforms (`os-arch`) whose newest build did
 *  not (FIX-76). Otherwise why there is none to show: still loading, the
 *  read failed, or this frontend has no release signing key to verify with. */
export type InstallerReleases =
  | { verified: AgentInstallerRelease[]; refused: string[] }
  | "loading"
  | "failed"
  | "unconfigured";

/** The operator's release keys, inlined at build time; null when unset or
 *  malformed, which offers no installer (fail closed). */
function releaseKeys() {
  return parseReleaseKeys(process.env.NEXT_PUBLIC_AGENT_RELEASE_PUBLIC_KEYS);
}

export function useAgentManagement(onChange: (update: AgentTabUpdate) => void) {
  const agentActions = useAgentActions();
  const rootActions = useRootActions();
  // The shell's volumes follow an attached root, or an agent's removal, at once.
  const refreshWorkspaceRoots = useRefreshWorkspaceRoots();
  const [agentName, setAgentName] = useState("");
  const [agentTunnelHostname, setAgentTunnelHostname] = useState("");
  const [enrollToken, setEnrollToken] = useState<{
    id: string;
    token: string;
    tunnelHostname: string;
    tunnelKey: string;
  } | null>(null);
  const [attaching, setAttaching] = useState<
    Record<string, { name: string; rootPath: string }>
  >({});
  const [busy, setBusy] = useState<string | null>(null);
  // The enrollment card's installers, read each time an enrollment is created
  // and on the card's "Check again", so builds published after the page loaded
  // show up (FIX-11). Only the newest read may land: an older one finishing
  // late, or one finishing after unmount, is dropped.
  const [releases, setReleases] = useState<InstallerReleases>("loading");
  const installerRead = useRef(0);
  useEffect(() => () => { installerRead.current += 1; }, []);

  async function loadInstallers(): Promise<void> {
    const read = ++installerRead.current;
    const keys = releaseKeys();
    if (!keys) {
      setReleases("unconfigured");
      return;
    }
    setReleases("loading");
    let installers: AgentInstallerRelease[];
    try {
      installers = await agentActions.installers();
    } catch {
      if (read === installerRead.current) setReleases("failed");
      return;
    }
    // Only a release the operator's key signed is offered (FIX-76).
    const checked = await Promise.all(installers.map(async (release) => ({ release, ok: await verifyReleaseSignature(release, keys) })));
    if (read !== installerRead.current) return;
    setReleases({
      verified: checked.filter((c) => c.ok).map((c) => c.release),
      refused: checked.filter((c) => !c.ok).map((c) => `${c.release.os}-${c.release.arch}`),
    });
  }

  async function runAction(
    actionKey: string,
    action: () => Promise<void>,
    fallbackMessage: string,
  ): Promise<void> {
    setBusy(actionKey);
    onChange({ error: "" });
    try {
      await action();
    } catch (err) {
      onChange({ error: (err as Error).message ?? fallbackMessage });
    } finally {
      setBusy(null);
    }
  }

  async function refreshAgents(): Promise<void> {
    try {
      onChange({ agents: await agentActions.list() });
    } catch (err) {
      onChange({ error: (err as Error).message ?? "Failed to load agents" });
    }
  }

  async function handleEnrollAgent(): Promise<void> {
    const trimmedName = agentName.trim();
    const trimmedHost = agentTunnelHostname.trim();
    if (!trimmedName) {
      onChange({ error: "Agent name is required." });
      return;
    }
    if (!trimmedHost) {
      onChange({
        error: "Tunnel hostname is required — Filestor routes downloads through Cloudflare Tunnel.",
      });
      return;
    }
    await runAction("enroll-agent", async () => {
      // Backend creates the agent AND enables the tunnel atomically — if
      // the tunnel-enable step fails (bad hostname, etc.), the agent row is
      // rolled back so the operator isn't left with a stranded record.
      const result = await agentActions.create({
        name: trimmedName,
        tunnelHostname: trimmedHost,
      });
      if (!result.tunnelKey || !result.tunnelHostname) {
        throw new Error("Tunnel enable did not return a signing key");
      }
      setEnrollToken({
        id: result.id,
        token: result.enrollToken,
        tunnelHostname: result.tunnelHostname,
        tunnelKey: result.tunnelKey,
      });
      // Anyone who can add an agent may download an installer (FIX-3).
      void loadInstallers();
      setAgentName("");
      setAgentTunnelHostname("");
      await refreshAgents();
    }, "Failed to create agent");
  }

  async function handleDeleteAgent(id: string): Promise<void> {
    await runAction(`delete-agent-${id}`, async () => {
      await agentActions.delete(id);
      void refreshWorkspaceRoots();
      await refreshAgents();
    }, "Failed to delete agent");
  }

  async function handleAttachRoot(agentId: string): Promise<void> {
    const form = attaching[agentId];
    if (!form) return;
    const rootName = form.name.trim();
    const rootPath = form.rootPath.trim();
    if (!rootName) {
      onChange({ error: "Root name is required." });
      return;
    }
    if (!rootPath || !rootPath.startsWith("/")) {
      onChange({
        error: "Root path must be an absolute path on the agent (e.g. /home/customer/Documents).",
      });
      return;
    }
    await runAction(`attach-${agentId}`, async () => {
      await rootActions.create({
        name: rootName,
        provider: "agent",
        agentId,
        agentRootPath: rootPath,
      });
      void refreshWorkspaceRoots();
      setAttaching((previous) => {
        const next = { ...previous };
        delete next[agentId];
        return next;
      });
      onChange({ roots: await rootActions.list() });
    }, "Failed to attach storage root");
  }

  function toggleAttach(agentId: string): void {
    setAttaching((previous) => {
      if (previous[agentId]) {
        const next = { ...previous };
        delete next[agentId];
        return next;
      }
      return { ...previous, [agentId]: { name: "", rootPath: "" } };
    });
  }

  return {
    agentName, setAgentName, agentTunnelHostname, setAgentTunnelHostname, enrollToken, releases,
    attaching, setAttaching, busy, refreshAgents, loadInstallers, handleEnrollAgent,
    handleDeleteAgent, handleAttachRoot, toggleAttach
  };
}
