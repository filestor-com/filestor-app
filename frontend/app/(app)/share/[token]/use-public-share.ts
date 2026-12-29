"use client";

import { useEffect, useState } from "react";
import { usePublicShareActions } from "@/lib/hooks";

type State =
  | { kind: "loading" }
  | { kind: "ready"; filename: string; size: number | null; expiresAt: string | null }
  | { kind: "unavailable" };

export function usePublicShare(token: string) {
  const shares = usePublicShareActions();
  const [snapshot, setSnapshot] = useState<{ token: string; state: State } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSnapshot({ token, state: { kind: "loading" } });
    if (token) {
      void shares.info(token).then((info) => {
        if (!cancelled) setSnapshot({ token, state: { kind: "ready", ...info } });
      }).catch(() => {
        if (!cancelled) setSnapshot({ token, state: { kind: "unavailable" } });
      });
    }
    return () => { cancelled = true; };
  }, [shares, token]);

  const state: State = snapshot?.token === token ? snapshot.state : { kind: "loading" };
  return { state, downloadUrl: shares.downloadUrl(token) };
}
