"use client";

import { MONTHLY_RATE, type Plan } from "@/lib/plan";

/** Wizard step 5 — success summary + "Go to Filestor" submit.
 *  Pure view: all state and handlers come from useSignupWizard via props. */
export function DoneStep({
  name,
  email,
  plan,
  error,
  submitting,
  requiresLogin = false,
}: {
  name: string;
  email: string;
  plan: Plan;
  error: string;
  submitting: boolean;
  /** Signup finished without a session — the button leads to /login. */
  requiresLogin?: boolean;
}) {
  return (
    <>
      {/* Hero: centered success badge + headline */}
      <div className="flex flex-col items-center gap-3 pt-2 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100">
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#059669"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </div>
        <h2 className="text-lg font-semibold text-text-primary">
          Welcome to Filestor, {(name || email.split("@")[0]).split(" ")[0]}.
        </h2>
        <p className="text-sm text-text-secondary">
          {requiresLogin
            ? "Your workspace is ready. Log in to continue."
            : "Your workspace is ready. Here's a summary of your account."}
        </p>
      </div>

      {/* Account summary card */}
      <div className="flex-1 rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary p-5">
        <SummaryRow label="Name" value={name || email.split("@")[0]} />
        <SummaryRow label="Email" value={email} />
        <SummaryRow
          label="Plan"
          value={plan === "individual" ? "Individual" : "Team"}
          detail={MONTHLY_RATE}
          last
        />
      </div>

      {error && (
        <p className="text-center text-xs text-danger">{error}</p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2.5 text-sm font-semibold text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
      >
        {submitting ? "Setting things up…" : requiresLogin ? "Log in to continue →" : "Go to Filestor →"}
      </button>

      <p className="text-center text-xs text-text-muted">
        Need to make a change? Email{" "}
        <a href="mailto:support@filestor.com" className="text-accent hover:underline">
          support@filestor.com
        </a>
        .
      </p>
    </>
  );
}

function SummaryRow({
  label,
  value,
  detail,
  last,
}: {
  label: string;
  value: string;
  detail?: string;
  last?: boolean;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-3 py-2.5 ${
        last ? "" : "border-b border-border-subtle"
      }`}
    >
      <span className="text-xs uppercase tracking-wider text-text-muted">{label}</span>
      <span className="flex-1 text-right">
        <span className="block truncate text-sm font-medium text-text-primary">{value}</span>
        {detail && <span className="mt-0.5 block text-xs text-text-muted">{detail}</span>}
      </span>
    </div>
  );
}
