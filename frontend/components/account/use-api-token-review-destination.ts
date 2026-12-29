"use client";
import { useEffect, useRef, useState } from "react";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useApiTokenActions } from "@/lib/hooks";
import { tokenActionError } from "@/lib/api-token-ui";
import { enterActionApproval } from "@/lib/api-token-navigation";
export function useApiTokenReviewDestination() {
  const actions = useApiTokenActions(), session = useAppSession();
  const userId = session.data?.user.id, sessionId = session.data?.session.id;
  const [state, setState] = useState<"checking" | "mint" | "action" | "error">("checking");
  const [message, setMessage] = useState("");
  const current = useRef({ live: true, epoch: 0, mint: false, abort: null as AbortController | null });
  async function refresh() {
    const owner = current.current; if (owner.mint) return;
    if (!AUTH_ENABLED) { owner.mint = true; setState("mint"); return; } owner.abort?.abort(); owner.abort = new AbortController();
    const epoch = ++owner.epoch; setState("checking"); setMessage("");
    try {
      const progress = await actions.progress(owner.abort.signal);
      if (!owner.live || owner.epoch !== epoch) return;
      if ("purpose" in progress) { setState("action"); enterActionApproval(progress.actionRequestId); }
      else { owner.mint = true; setState("mint"); }
    } catch (error) { if (owner.live && owner.epoch === epoch) { setMessage(tokenActionError(error)); setState("error"); } }
  }
  useEffect(() => { current.current.live = true; if (!session.isPending) void refresh(); return () => { current.current.live = false; current.current.epoch++; current.current.abort?.abort(); }; }, [userId, sessionId, session.isPending]);
  return { state, message, refresh };
}
