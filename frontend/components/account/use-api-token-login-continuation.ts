"use client";
import { useEffect, useRef, useState } from "react";
import { AUTH_ENABLED } from "@/lib/auth-client";
import { useApiTokenActions } from "@/lib/hooks";
import { ApiError } from "@/lib/api-error";
import { enterTokenReview } from "@/lib/api-token-navigation";
export function useApiTokenLoginContinuation() {
  const actions = useApiTokenActions();
  const [state, setState] = useState<"checking" | "ordinary" | "bound" | "unknown">(AUTH_ENABLED ? "checking" : "ordinary");
  const current = useRef({ live: true, epoch: 0, accepted: false });
  async function probe() {
    const epoch = ++current.current.epoch; setState("checking");
    try {
      await actions.progress();
      if (!current.current.live || current.current.epoch !== epoch) return;
      current.current.accepted = true; setState("bound"); enterTokenReview();
    } catch (error) {
      if (!current.current.live || current.current.epoch !== epoch) return;
      setState(!current.current.accepted && error instanceof ApiError && [401, 403, 404].includes(error.status) ? "ordinary" : "unknown");
    }
  }
  useEffect(() => { current.current.live = true; if (AUTH_ENABLED) void probe(); return () => { current.current.live = false; current.current.epoch += 1; }; }, []);
  return { state, ordinary: state === "ordinary", retry: probe, chooseOrdinary: () => { if (!current.current.accepted) { current.current.epoch += 1; setState("ordinary"); } } };
}
