"use client";

import { CreditCard } from "lucide-react";
import { useBillingCard } from "./use-billing-card";
import type { StripeSubscriptionResponse } from "@/lib/api";
import { formatDate } from "@/lib/format";

type ActiveSnapshot = Extract<StripeSubscriptionResponse, { enabled: true }>;

const PLAN_LABELS: Record<"individual" | "team", string> = {
  individual: "Individual",
  team: "Team",
};

/** Trust line displayed beneath the Update-payment-method button. PCI
 *  compliance is the substantive reason we route to the Stripe Portal at
 *  all; this copy makes that fact visible to the customer. Single source
 *  so the not-canceling and canceling branches stay in sync. */
const STRIPE_TRUST_NOTE =
  "Card details are stored securely by Stripe. Filestor never sees or stores your full payment information.";

/** Current-subscription card. Owner/admin-only — gated at the call site
 *  (the `/billing` page does this) so the API's 403 doesn't flash for
 *  read-only members during the first paint.
 *
 *  The feature ViewModel owns mutations; the parent page is the single fetcher of the
 *  subscription snapshot and passes it in. `onChange` is called after a
 *  successful cancel so the parent re-fetches and the badge flips to
 *  "canceling" via the new snapshot (no local optimistic state needed). */
export function BillingCard({
  snapshot,
  onChange,
}: {
  snapshot: ActiveSnapshot;
  onChange: () => Promise<void>;
}) {
  const planLabel = PLAN_LABELS[snapshot.plan];
  const { cancelLoading, confirmingCancel, setConfirmingCancel, portalLoading, error, view, openPortal, confirmCancel } = useBillingCard(snapshot, onChange);

  return (
    <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4">
        <div className="flex items-center gap-2">
          <CreditCard size={14} className="text-text-secondary" />
          <h2 className="text-base font-semibold">Billing</h2>
        </div>
        {view === "active" && snapshot.subscriptionStatus && (
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${
              snapshot.cancelAtPeriodEnd
                ? "bg-amber-500/10 text-amber-700"
                : snapshot.subscriptionStatus === "active" ||
                    snapshot.subscriptionStatus === "trialing"
                  ? "bg-emerald-500/10 text-emerald-700"
                  : "bg-amber-500/10 text-amber-700"
            }`}
          >
            {snapshot.cancelAtPeriodEnd ? "canceling" : snapshot.subscriptionStatus}
          </span>
        )}
      </div>
      <div className="grid gap-3 px-6 py-4 text-sm text-text-secondary">
        {error && (
          <p className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        {view === "active" ? (
          <>
            <div className="grid gap-1.5">
              <p className="text-text-secondary">
                Plan: <strong className="text-text-primary">{planLabel}</strong>
              </p>
              {snapshot.currentPeriodEnd && (
                <p className="text-text-muted">
                  {snapshot.cancelAtPeriodEnd ? "Access ends" : "Renews"}{" "}
                  {formatDate(snapshot.currentPeriodEnd)}
                </p>
              )}
            </div>
            {confirmingCancel ? (
              <div className="rounded-[var(--radius-input)] border border-amber-500/40 bg-amber-500/5 px-4 py-3">
                <p className="text-sm text-text-primary">
                  Cancel your {planLabel} subscription?
                </p>
                <p className="mt-1 text-xs text-text-secondary">
                  You'll keep access through{" "}
                  {snapshot.currentPeriodEnd
                    ? formatDate(snapshot.currentPeriodEnd)
                    : "the end of your billing period"}
                  . Subscriptions canceled within 30 days of starting are
                  eligible for a full refund of plan charges — service
                  charges are non-refundable.
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingCancel(false)}
                    disabled={cancelLoading}
                    className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover disabled:opacity-60"
                  >
                    Keep subscription
                  </button>
                  <button
                    type="button"
                    onClick={confirmCancel}
                    disabled={cancelLoading}
                    className="rounded-[var(--radius-button)] bg-danger px-3 py-1.5 text-sm font-medium text-text-on-danger transition-colors hover:bg-danger/90 disabled:opacity-60"
                  >
                    {cancelLoading ? "Canceling…" : "Yes, cancel"}
                  </button>
                </div>
              </div>
            ) : !snapshot.cancelAtPeriodEnd ? (
              <>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={openPortal}
                    disabled={portalLoading}
                    className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-hover disabled:opacity-60"
                  >
                    {portalLoading ? "Opening Stripe…" : "Update payment method"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingCancel(true)}
                    className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover"
                  >
                    Cancel subscription
                  </button>
                </div>
                <p className="text-xs text-text-muted">{STRIPE_TRUST_NOTE}</p>
              </>
            ) : (
              // Canceling — Portal stays available so the customer can still
              // update the card on file before the final invoice settles.
              <>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={openPortal}
                    disabled={portalLoading}
                    className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-hover disabled:opacity-60"
                  >
                    {portalLoading ? "Opening Stripe…" : "Update payment method"}
                  </button>
                </div>
                <p className="text-xs text-text-muted">{STRIPE_TRUST_NOTE}</p>
              </>
            )}
            {snapshot.cancelAtPeriodEnd && (
              <p className="text-xs text-text-muted">
                Your subscription is set to end at the next billing date.
              </p>
            )}
          </>
        ) : view === "incomplete" ? (
          <>
            <p>
              You started a subscription but didn't finish payment. Pick up
              where you left off to activate your workspace.
            </p>
            <div>
              <a
                href="/signup?resume=1"
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-button)] bg-accent px-3 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover"
              >
                Complete subscription
              </a>
            </div>
          </>
        ) : (
          <>
            <p>
              You haven't started a paid plan yet. Subscribe to upgrade your
              workspace and unlock team features.
            </p>
            <div>
              <a
                href="/pricing"
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-button)] bg-accent px-3 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover"
              >
                See plans
              </a>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
