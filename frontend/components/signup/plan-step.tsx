"use client";

import { MONTHLY_RATE, type Plan } from "@/lib/plan";

/** Wizard step 3 — plan radiogroup + back/continue.
 *  Pure view: all state and handlers come from useSignupWizard via props. */
export function PlanStep({
  plan,
  setPlan,
  submitting,
  onBack,
}: {
  plan: Plan;
  setPlan: (v: Plan) => void;
  submitting: boolean;
  onBack: () => void;
}) {
  return (
    <>
      <p className="text-sm text-text-secondary">
        <strong className="text-text-primary">30-day money-back guarantee</strong> — cancel
        within 30 days for a full refund on subscription charges.
      </p>
      <p className="text-xs text-text-muted -mt-2">
        Service charge is non-refundable.
      </p>

      {/* flex-1 lets the radiogroup soak up the form's empty vertical
          space; the two cards inside flex with equal heights so they
          fill it together instead of leaving a gap above the buttons. */}
      <fieldset className="flex flex-1 flex-col">
        <legend className="sr-only">Plan</legend>
        <div
          role="radiogroup"
          aria-label="Plan"
          className="flex flex-1 flex-col gap-3"
        >
          <PlanCard
            label="Individual"
            price={MONTHLY_RATE}
            blurb="Just for me. No teammates."
            selected={plan === "individual"}
            onClick={() => setPlan("individual")}
          />
          <PlanCard
            label="Team"
            price={MONTHLY_RATE}
            blurb="Pay for yourself and each member who joins."
            selected={plan === "team"}
            onClick={() => setPlan("team")}
          />
        </div>
      </fieldset>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onBack}
          className="flex-1 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover"
        >
          Back
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="flex-1 rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {submitting ? "Creating account..." : "Continue"}
        </button>
      </div>
    </>
  );
}

function PlanCard({
  label,
  price,
  blurb,
  selected,
  onClick,
}: {
  label: string;
  price: string;
  blurb: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      // flex-1 makes each card share the radiogroup's height equally so the
      // pair fills the available vertical space on step 3.
      className={`flex w-full flex-1 items-start gap-3 rounded-[var(--radius-input)] border p-5 text-left transition-colors ${
        selected ? "border-accent bg-accent/5" : "border-border hover:bg-bg-hover"
      }`}
    >
      <span
        className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
          selected ? "border-accent" : "border-border"
        }`}
      >
        {selected && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
      </span>
      <span className="flex-1">
        <span className="flex flex-col gap-1">
          <span className="text-base font-semibold text-text-primary">{label}</span>
          <span className="text-sm text-text-secondary">{price}</span>
        </span>
        <span className="mt-1.5 block text-sm text-text-secondary">{blurb}</span>
      </span>
    </button>
  );
}
