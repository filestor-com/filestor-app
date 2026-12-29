"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Receipt } from "lucide-react";
import { isStripeHostedUrl } from "@/lib/api";
import { useBillingActions } from "@/lib/hooks";
import { formatDate } from "@/lib/format";

type Transaction = {
  id: string;
  date: string;
  amountPaid: number;
  amountRefunded: number;
  currency: string;
  status: string;
  description: string;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
};

type LoadState =
  | { kind: "loading" }
  | { kind: "stripe-disabled" }
  | { kind: "empty" }
  | { kind: "loaded"; transactions: Transaction[] };

/** Format a Stripe amount (smallest currency unit) into a display string.
 *  Stripe stores amounts as integers — cents for USD, yen for JPY, etc. */
function formatAmount(amount: number, currency: string): string {
  // Zero-decimal currencies per Stripe docs — JPY, KRW, VND, etc. For our
  // tier where we only price in USD this branch is unreachable, but the
  // check is cheap and future-proofs against a multi-currency rollout.
  const zeroDecimal = new Set(["jpy", "krw", "vnd", "huf", "isk", "twd"]);
  const divisor = zeroDecimal.has(currency.toLowerCase()) ? 1 : 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amount / divisor);
}

const STATUS_STYLES: Record<string, string> = {
  paid: "bg-emerald-500/10 text-emerald-700",
  open: "bg-amber-500/10 text-amber-700",
  void: "bg-text-muted/10 text-text-muted",
  uncollectible: "bg-red-500/10 text-red-700",
  draft: "bg-text-muted/10 text-text-muted",
};

/** Recent invoices for the org's Stripe customer. Each row links to the
 *  Stripe-hosted invoice page so customers can view line items, download
 *  the PDF, or see refund details without an account.
 *
 *  Owner/admin-only — the calling /billing page gates on
 *  `canManageBilling` already; this card just renders nothing when the
 *  API returns `enabled: false` (Stripe not configured server-side). */
export function TransactionsCard() {
  const billingActions = useBillingActions();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    billingActions
      .transactions()
      .then((res) => {
        if (cancelled) return;
        if (!res.enabled) {
          setState({ kind: "stripe-disabled" });
          return;
        }
        if (res.transactions.length === 0) {
          setState({ kind: "empty" });
          return;
        }
        setState({ kind: "loaded", transactions: res.transactions });
      })
      .catch((err) => {
        if (cancelled) return;
        setError((err as Error).message ?? "Couldn't load transactions");
        setState({ kind: "empty" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.kind === "stripe-disabled") return null;

  return (
    <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4">
        <div className="flex items-center gap-2">
          <Receipt size={14} className="text-text-secondary" />
          <h2 className="text-base font-semibold">Transactions</h2>
        </div>
      </div>
      <div className="px-6 py-4 text-sm text-text-secondary">
        {error && (
          <p className="mb-3 rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        {state.kind === "loading" && <p className="text-text-muted">Loading transactions…</p>}
        {state.kind === "empty" && (
          <p className="text-text-muted">
            No transactions yet. Your invoices will appear here after your first payment.
          </p>
        )}
        {state.kind === "loaded" && (
          <ul className="grid divide-y divide-border-subtle">
            {state.transactions.map((tx) => (
              <li key={tx.id} className="grid grid-cols-[1fr_auto] items-center gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-text-primary">
                      {formatAmount(tx.amountPaid, tx.currency)}
                    </span>
                    {tx.amountRefunded > 0 && (
                      <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700">
                        {formatAmount(tx.amountRefunded, tx.currency)} refunded
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        STATUS_STYLES[tx.status] ?? "bg-text-muted/10 text-text-muted"
                      }`}
                    >
                      {tx.status}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {formatDate(tx.date)} · {tx.description}
                  </p>
                </div>
                {/* Render the link only for a URL we can vouch for. The
                    backend builds these from the Stripe SDK, so this is
                    defense-in-depth against a compromised or buggy server —
                    an unchecked href accepts `javascript:`, which React
                    warns about but still renders. */}
                {isStripeHostedUrl(tx.hostedInvoiceUrl) && (
                  <a
                    href={tx.hostedInvoiceUrl!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-hover"
                  >
                    View on Stripe
                    <ExternalLink size={11} />
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
