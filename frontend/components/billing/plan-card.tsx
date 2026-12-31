"use client";

import { MONTHLY_RATE } from "@/lib/plan";
import { Layers } from "lucide-react";
import { usePlanCard } from "./use-plan-card";
import type { StripeSubscriptionResponse } from "@/lib/api";

type ActiveSnapshot = Extract<StripeSubscriptionResponse, { enabled: true }>;

const PLAN_LABEL: Record<"individual" | "team", string> = {
  individual: "Individual",
  team: "Team",
};

function formatDayMonthYear(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const day = date.toLocaleDateString("en-US", { day: "2-digit", timeZone: "UTC" });
  const month = date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const year = date.toLocaleDateString("en-US", { year: "numeric", timeZone: "UTC" });
  return `${day} ${month} ${year}`;
}

/** First section on /billing. Shows the workspace's current plan tier
 *  with one primary action depending on state:
 *    - Individual + active sub      → "Upgrade to Team"
 *    - Team + active sub + only-owner → "Downgrade to Individual"
 *    - Team + active sub + other members → disabled downgrade w/ hint
 *    - Canceling-or-canceled w/ customer → "Reactivate Plan" (uses prior plan)
 *    - No customer yet              → no action (BillingCard handles "See plans")
 *
 *  The feature ViewModel owns mutations; the parent `/billing` page is the single fetcher
 *  of the subscription snapshot and passes it in. `onChange` is called
 *  after a successful mutation so the parent re-fetches once and both
 *  cards re-render from the fresh snapshot. */
export function PlanCard({
  snapshot,
  onChange,
}: {
  snapshot: ActiveSnapshot;
  onChange: () => Promise<void>;
}) {
  const { pendingAction, confirmingAction, setConfirmingAction, error, targetPlan, hasScheduledDowngrade, downgradeDisabled, canReactivate, confirmPlanAction, reactivate } = usePlanCard(snapshot, onChange);

  return (
    <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4">
        <div className="flex items-center gap-2">
          <Layers size={14} className="text-text-secondary" />
          <h2 className="text-base font-semibold">Plan</h2>
        </div>
      </div>
      <div className="grid gap-3 px-6 py-4 text-sm text-text-secondary">
        {error && (
          <p className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="grid gap-1.5">
          <p className="text-text-secondary">
            Current: <strong className="text-text-primary">{PLAN_LABEL[snapshot.plan]}</strong>
          </p>
          <p className="text-text-muted">New subscriptions cost {MONTHLY_RATE}. {snapshot.hasSubscription && "See your invoices for your current rate."}</p>
        </div>
        {confirmingAction ? (
          <div className="rounded-[var(--radius-input)] border border-amber-500/40 bg-amber-500/5 px-4 py-3">
            <p className="text-sm text-text-primary">
              {confirmingAction === "upgrade"
                ? "Upgrade to Team?"
                : confirmingAction === "downgrade"
                  ? "Downgrade to Individual?"
                  : "Cancel scheduled downgrade?"}
            </p>
            <p className="mt-1 text-xs text-text-secondary">
              {confirmingAction === "upgrade"
                ? "Your workspace will move to the Team plan and Stripe will invoice the prorated upgrade immediately."
                : confirmingAction === "downgrade"
                  ? `Your workspace will stay on Team until ${snapshot.currentPeriodEnd ? formatDayMonthYear(snapshot.currentPeriodEnd) : "the end of your billing period"}, then move to Individual. On per-seat plans, people cannot join while the downgrade is scheduled. Team Context will be suspended when the plan changes. Replace tokens that read it to keep working on Notes, Files, Issues and Boards.`
                  : `Your workspace will stay on Team and the scheduled downgrade${snapshot.scheduledDowngradeEffectiveAt ? ` on ${formatDayMonthYear(snapshot.scheduledDowngradeEffectiveAt)}` : ""} will be cancelled.`}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmingAction(null)}
                disabled={pendingAction !== null}
                className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover disabled:opacity-60"
              >
                Keep current plan
              </button>
              <button
                type="button"
                onClick={confirmPlanAction}
                disabled={pendingAction !== null}
                className="rounded-[var(--radius-button)] bg-amber-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-amber-700 disabled:opacity-60"
              >
                {pendingAction === "upgrade"
                  ? "Upgrading…"
                  : pendingAction === "downgrade"
                    ? "Downgrading…"
                    : pendingAction === "cancelDowngrade"
                      ? "Canceling downgrade…"
                      : confirmingAction === "upgrade"
                        ? "Yes, upgrade"
                        : confirmingAction === "downgrade"
                          ? "Yes, downgrade"
                          : "Yes, cancel downgrade"}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 pt-1">
            {canReactivate ? (
              <button
                type="button"
                onClick={reactivate}
                disabled={pendingAction !== null}
                className="rounded-[var(--radius-button)] bg-accent px-3 py-1.5 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {pendingAction === "reactivate" ? "Reactivating…" : "Reactivate Plan"}
              </button>
            ) : snapshot.hasSubscription && snapshot.plan === "individual" ? (
              <button
                type="button"
                onClick={() => setConfirmingAction("upgrade")}
                disabled={pendingAction !== null}
                className="rounded-[var(--radius-button)] bg-accent px-3 py-1.5 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                Upgrade to Team
              </button>
            ) : snapshot.hasSubscription && snapshot.plan === "team" && !hasScheduledDowngrade ? (
              <button
                type="button"
                onClick={() => setConfirmingAction("downgrade")}
                disabled={pendingAction !== null || downgradeDisabled}
                title={downgradeDisabled ? "Remove all teammates to downgrade" : undefined}
                className="rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                Downgrade to Individual
              </button>
            ) : null}
          </div>
        )}
        {downgradeDisabled && (
          <p className="text-xs text-text-muted">
            Remove all teammates before downgrading to Individual.
          </p>
        )}
        {hasScheduledDowngrade && snapshot.scheduledDowngradeEffectiveAt && (
          <div className="grid gap-2">
            <p className="text-xs text-text-muted">
              Your plan will be downgraded to Individual Plan on{" "}
              {formatDayMonthYear(snapshot.scheduledDowngradeEffectiveAt)}.
            </p>
            {confirmingAction !== "cancelDowngrade" && (
              <button
                type="button"
                onClick={() => setConfirmingAction("cancelDowngrade")}
                disabled={pendingAction !== null}
                className="w-fit rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover disabled:opacity-60"
              >
                Cancel downgrade
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
