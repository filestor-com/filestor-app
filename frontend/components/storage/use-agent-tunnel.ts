"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { StorageAgent } from "@/lib/api";
import { useAgentActions } from "@/lib/hooks";

type TunnelAction = "enable" | "rotate" | "disable";
export function useAgentTunnel(open: boolean, agent: StorageAgent | null, onSaved: () => void | Promise<void>) {
  const agentActions = useAgentActions();
  const scope = JSON.stringify([open, agent?.id]);
  const activeScope = useRef<string | null>(null);
  const [stateScope, setStateScope] = useState(scope);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [issuedHostname, setIssuedHostname] = useState<string | null>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  const saved = useRef(onSaved);
  useLayoutEffect(() => { saved.current = onSaved; }, [onSaved]);
  const cancel = useCallback(() => {
    generation.current++;
    // UI cancellation cannot abort a server-side rotation. Keep its guard
    // until the original request (and refresh) settles.
    setBusy(pending.current);
    setError("");
    setIssuedKey(null);
    setIssuedHostname(null);
  }, []);

  useLayoutEffect(() => {
    activeScope.current = scope;
    setStateScope(scope);
    cancel();
    return () => { activeScope.current = null; generation.current++; };
  }, [scope, cancel]);

  async function run(action: TunnelAction, hostname: string): Promise<void> {
    if (!open || !agent || activeScope.current !== scope || pending.current) return;
    const started = generation.current;
    const current = () => started === generation.current;
    pending.current = true;
    setBusy(true);
    setError("");
    setIssuedKey(null);
    setIssuedHostname(null);
    const submittedHostname = hostname.trim();
    try {
      const result = await agentActions.setTunnel(agent.id, {
        action, hostname: action === "disable" ? undefined : submittedHostname,
      });
      if (!current()) return;
      if (action !== "disable" && result.tunnelKey) {
        setIssuedKey(result.tunnelKey);
        setIssuedHostname(submittedHostname);
      }
      await saved.current();
    } catch (error) {
      if (current()) setError((error as Error).message ?? "Failed to update tunnel config");
    } finally {
      pending.current = false;
      if (activeScope.current !== null) setBusy(false);
    }
  }

  const visible = stateScope === scope;
  return {
    busy: pending.current || (visible && busy), error: visible ? error : "",
    issuedKey: visible ? issuedKey : null, issuedHostname: visible ? issuedHostname : null,
    tunnelConfigured: !!agent?.tunnelHostname, run, cancel,
  };
}
