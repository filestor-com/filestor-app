"use client";

import { PageHeader } from "@/components/shell/page-header";
import { CreditCard } from "lucide-react";
import { useBillingPage } from "./use-billing-page";
import { BillingCard } from "@/components/billing/billing-card";
import { PlanCard } from "@/components/billing/plan-card";
import { TransactionsCard } from "@/components/billing/transactions-card";

/** Owner/admin only — mirrors the gate on `/api/stripe/subscription`. The
 *  page ViewModel is the single fetcher of the subscription snapshot, then passes it
 *  to PlanCard + BillingCard as props plus a `refresh` callback. Keeping
 *  the state in its ViewModel eliminates the duplicate `/api/stripe/subscription` round
 *  trip the two cards used to do independently (each one hitting Stripe to
 *  resolve `cancel_at_period_end`) and keeps both cards' labels in sync. */
export default function BillingPage() {
  const { session, isPending, state, transactionsVersion, canManageBilling, refresh } = useBillingPage();

  if (isPending || !session?.user) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <div className="text-text-secondary">Loading billing...</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Billing"
        icon={<CreditCard size={20} />}
        meta="Manage your subscription, payment method, and invoices."
      />

      {!canManageBilling ? (
        <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary px-6 py-8 text-center shadow-[0_1px_2px_0_var(--color-shadow)]">
          <p className="text-sm text-text-secondary">
            Billing is managed by owners and admins of your workspace. Ask one of them to make changes here.
          </p>
        </section>
      ) : (
        <>
          {state.kind === "loading" ? (
            <p className="text-sm text-text-secondary">Loading subscription...</p>
          ) : state.kind === "error" ? (
            <p className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
              {state.message}
            </p>
          ) : state.kind === "ready" ? (
            <>
              <PlanCard snapshot={state.snapshot} onChange={refresh} />
              <BillingCard snapshot={state.snapshot} onChange={refresh} />
            </>
          ) : null}
          {/* Mount immediately so transaction history loads in parallel
              with the subscription snapshot. */}
          <TransactionsCard key={transactionsVersion} />
        </>
      )}
    </div>
  );
}
