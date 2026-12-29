"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useBillingActions } from "@/lib/hooks";
import type { StripeSubscriptionResponse } from "@/lib/api";

type ActiveSnapshot = Extract<StripeSubscriptionResponse, { enabled: true }>;

export function usePlanCard(snapshot: ActiveSnapshot, onChange: () => Promise<void>) {
  const router = useRouter();
  const billingActions = useBillingActions();
  const [pendingAction, setPendingAction] = useState<
    "upgrade" | "downgrade" | "cancelDowngrade" | "reactivate" | null
  >(null);
  const [confirmingAction, setConfirmingAction] = useState<
    "upgrade" | "downgrade" | "cancelDowngrade" | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  const targetPlan: "individual" | "team" = snapshot.plan === "team" ? "individual" : "team";
  const hasOtherMembers = snapshot.memberCount > 1;
  const hasScheduledDowngrade = snapshot.scheduledDowngrade && Boolean(snapshot.scheduledDowngradeEffectiveAt);
  // Downgrade Team → Individual is blocked when there are teammates left
  // on the workspace; they'd be in an inconsistent state on Individual.
  const downgradeDisabled = snapshot.plan === "team" && hasOtherMembers;
  // Reactivate is offered when the subscription is on its way out or
  // already gone, AND the user has a customer on file (so they can come
  // back via the existing payment method).
  const canReactivate =
    snapshot.hasCustomer && (snapshot.cancelAtPeriodEnd || !snapshot.hasSubscription);

  const changePlan = async (newPlan: "individual" | "team") => {
    setError(null);
    setPendingAction(newPlan === "team" ? "upgrade" : "downgrade");
    try {
      const res = await billingActions.changePlan({ plan: newPlan });
      if (!res.ok && res.paymentActionRequired) {
        window.location.assign(res.portalUrl);
        return;
      }
      setConfirmingAction(null);
      await onChange();
    } catch (err) {
      setError((err as Error).message ?? "Couldn't change plan");
    } finally {
      setPendingAction(null);
    }
  };

  const cancelScheduledDowngrade = async () => {
    setError(null);
    setPendingAction("cancelDowngrade");
    try {
      await billingActions.cancelScheduledDowngrade();
      setConfirmingAction(null);
      await onChange();
    } catch (err) {
      setError((err as Error).message ?? "Couldn't cancel downgrade");
    } finally {
      setPendingAction(null);
    }
  };

  const reactivate = async () => {
    setError(null);
    setPendingAction("reactivate");
    try {
      const res = await billingActions.reactivateSubscription();
      if (res.requiresCheckout) {
        // Fully-canceled subscription → route through the signup wizard's
        // resume flow, which collects a fresh card through Checkout.
        // localStorage stashes the plan choice so step 3 lands on the
        // right tier.
        try {
          localStorage.setItem("filestor.signup.plan", res.plan);
        } catch { /* harmless */ }
        router.push("/signup?resume=1");
        return;
      }
      await onChange();
    } catch (err) {
      setError((err as Error).message ?? "Couldn't reactivate plan");
    } finally {
      setPendingAction(null);
    }
  };

  const confirmPlanAction = () => {
    if (confirmingAction === "cancelDowngrade") void cancelScheduledDowngrade();
    else if (confirmingAction) void changePlan(confirmingAction === "upgrade" ? "team" : "individual");
  };

  return { pendingAction, confirmingAction, setConfirmingAction, error, targetPlan, hasScheduledDowngrade, downgradeDisabled, canReactivate, confirmPlanAction, reactivate };
}
