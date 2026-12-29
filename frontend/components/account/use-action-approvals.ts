"use client";
import { useEffect, useRef, useState } from "react";
import type { ApiTokenActionApprovalDto } from "@filestor/shared/api-tokens";
import { useAppSession, AUTH_ENABLED } from "@/lib/auth-client";
import { useActionApprovalActions } from "@/lib/hooks";
import { tokenActionError } from "@/lib/api-token-ui";
export type ActionApprovalsModel = ReturnType<typeof useActionApprovals>;
export function useActionApprovals() {
  const actions = useActionApprovalActions(), session = useAppSession();
  const key = JSON.stringify([session.data?.user.id, session.data?.session?.id]);
  const [result, setResult] = useState<{ key: string; items: readonly ApiTokenActionApprovalDto[]; message: string; loading: boolean }>({ key, items: [], message: "", loading: true });
  const current = useRef({ key, epoch: 0, live: true, abort: null as AbortController | null });
  if (current.current.key !== key) { current.current.abort?.abort(); current.current.key = key; current.current.epoch++; }
  async function refresh() {
    const own = current.current;
    if (session.isPending || !AUTH_ENABLED || !session.data?.user.id || !session.data.session?.id || !own.live || own.key !== key) return;
    own.abort?.abort(); own.abort = new AbortController(); const epoch = ++own.epoch;
    setResult({ key, items: [], message: "", loading: true });
    try { const value = await actions.list(own.abort.signal); if (own.live && own.epoch === epoch && own.key === key) setResult({ key, items: value.items, message: "", loading: false }); }
    catch (error) { if (own.live && own.epoch === epoch && own.key === key) setResult({ key, items: [], message: tokenActionError(error), loading: false }); }
  }
  useEffect(() => {
    current.current.live = true; if (!session.isPending) void refresh();
    return () => { current.current.live = false; current.current.epoch++; current.current.abort?.abort(); };
  }, [key, session.isPending]);
  return { ...(!session.isPending && result.key === key ? result : { items: [], message: "", loading: true }), refresh };
}
