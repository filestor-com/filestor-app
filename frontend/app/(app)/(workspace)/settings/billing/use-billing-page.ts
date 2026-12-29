"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { HOME_PATH } from "@/lib/landing";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import type { StripeSubscriptionResponse } from "@/lib/api";
import { useBillingActions } from "@/lib/hooks";
import { canManageMembers, effectiveWorkspaceRole } from "@/lib/permissions";

type ActiveSnapshot = Extract<StripeSubscriptionResponse, { enabled: true }>;

type LoadState =
  | { kind: "loading" }
  | { kind: "stripe-disabled" }
  | { kind: "ready"; snapshot: ActiveSnapshot }
  | { kind: "error"; message: string };

export function useBillingPage() {
  const billingActions = useBillingActions();
  const router = useRouter();
  const appSession = useAppSession();
  const { data: session, isPending } = appSession;
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [transactionsVersion, setTransactionsVersion] = useState(0);

  // The looked-up workspace role only: an unresolved base `admin` never
  // requests billing (docs/design/role-resolved-least-privilege.md).
  const canManageBilling = canManageMembers(effectiveWorkspaceRole(appSession));

  // The dev auth bypass has no Better Auth session for this page. Signed-out
  // visitors never get here: the workspace shell sends them to login first
  // (docs/design/ui-refresh.md Appendix A, Session).
  useEffect(() => {
    if (!AUTH_ENABLED) router.replace(HOME_PATH);
  }, [router]);

  const refresh = useCallback(async (refreshTransactions = true) => {
    const res = await billingActions.subscription();
    if (!res.enabled) {
      setState({ kind: "stripe-disabled" });
      return;
    }
    setState({ kind: "ready", snapshot: res });
    if (refreshTransactions) {
      setTransactionsVersion((version) => version + 1);
    }
  }, [billingActions]);

  useEffect(() => {
    if (!session?.user?.id || !canManageBilling) return;
    let cancelled = false;
    refresh(false).catch((err) => {
      if (cancelled) return;
      setState({
        kind: "error",
        message: (err as Error).message ?? "Couldn't load billing",
      });
    });
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, canManageBilling, refresh]);

  return { session, isPending, state, transactionsVersion, canManageBilling, refresh };
}
