"use client";

import { useState } from "react";
import { useBillingActions } from "@/lib/hooks";
import type { StripeSubscriptionResponse } from "@/lib/api";

type ActiveSnapshot = Extract<StripeSubscriptionResponse, { enabled: true }>;

export function useBillingCard(snapshot: ActiveSnapshot, onChange: () => Promise<void>) {
  const billingActions = useBillingActions();
  const [cancelLoading, setCancelLoading] = useState(false);
  /** When true, the in-card Cancel button has been clicked but not yet
   *  confirmed — we swap the action area for a confirmation prompt. */
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Derive the three view states from the snapshot. "incomplete" =
  // customer exists but no live subscription — the user reached the
  // wizard's payment step and bailed. Require BOTH `hasSubscription` and
  // `subscriptionStatus`: the briefly-inconsistent webhook-race shape
  // (id stored, status null) should render as incomplete, not active.
  const view: "active" | "incomplete" | "no-subscription" =
    snapshot.hasSubscription && snapshot.subscriptionStatus
      ? "active"
      : snapshot.hasCustomer
        ? "incomplete"
        : "no-subscription";

  /** Open the Stripe Customer Portal in a new tab so the user can return
   *  to /billing without a back-button round-trip. Plan changes, cancel,
   *  and reactivation are wired natively above — Portal is here for the
   *  one thing we don't surface natively yet: updating the payment method
   *  on file. The /api/stripe/portal-session route 503s when Stripe is
   *  disabled, which we render inline rather than treating as a hard
   *  error (operators running without Stripe shouldn't see this button
   *  at all, but the gate at the page level already handles that).
   *
   *  `noopener,noreferrer` blocks the opened tab from accessing
   *  `window.opener` and prevents leaking the Referer header to Stripe
   *  (defense-in-depth — Stripe doesn't need it). */
  const openPortal = async () => {
    setPortalLoading(true);
    setError(null);
    try {
      const { url } = await billingActions.portalSession();
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError((err as Error).message ?? "Couldn't open the Stripe portal");
    } finally {
      // Always re-enable the button — even on success we don't navigate
      // away from /billing, so leaving it disabled would strand the user
      // if they want to open the Portal again.
      setPortalLoading(false);
    }
  };

  const confirmCancel = async () => {
    setCancelLoading(true);
    setError(null);
    try {
      await billingActions.cancelSubscription();
      setConfirmingCancel(false);
    } catch (err) {
      setError((err as Error).message ?? "Couldn't cancel subscription");
      setCancelLoading(false);
      return;
    }
    // Refresh in a separate try: a network blip on re-fetch shouldn't
    // surface as a misleading "couldn't cancel" error — the cancel
    // already succeeded and the next page load reconciles.
    try {
      await onChange();
    } catch {
      /* harmless */
    } finally {
      setCancelLoading(false);
    }
  };

  return { cancelLoading, confirmingCancel, setConfirmingCancel, portalLoading, error, view, openPortal, confirmCancel };
}
