"use client";

import { MONTHLY_RATE } from "@/lib/plan";
import { CredentialsStep } from "./credentials-step";
import { DoneStep } from "./done-step";
import { PaymentStep } from "./payment-step";
import { PlanStep } from "./plan-step";
import { useSignupWizard } from "./use-signup-wizard";
import { VerifyStep } from "./verify-step";

/** The /signup wizard shell — `<form>` + step indicator + error banner,
 *  with each step's JSX delegated to a props-driven step component and
 *  all state/behavior to useSignupWizard. */
export function SignupWizard() {
  const w = useSignupWizard();

  if (w.loading || w.verifyingCompletion) {
    return (
      <main className="flex h-screen items-center justify-center bg-bg-primary">
        <div className="text-text-secondary">
          {w.verifyingCompletion ? "Confirming your subscription…" : "Loading..."}
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col items-center overflow-y-auto bg-bg-primary">
      <form
        onSubmit={w.onSubmit}
        // `autoComplete="off"` on the form is a defense-in-depth layer
        // on top of the field-level `autocomplete="new-password"` below.
        // Chrome and Firefox honor the field hint in most cases but fall
        // back to autofill when only one credential is saved for the
        // domain — which manifests as a user "logging in" via the
        // signup wizard after a DB wipe, accidentally creating a fresh
        // duplicate account. The form-level hint plus the wizard-scoped
        // input names below disambiguate this for the browser's heuristic.
        autoComplete="off"
        // Form min-height keeps every step visually the same size so the
        // dialog doesn't snap-shrink between steps. 560px is measured from
        // step 1's tallest layout (title + indicator + 4 inputs + buttons
        // + Google button + log-in link).
        className="my-auto flex w-full shrink-0 min-h-[560px] max-w-sm flex-col space-y-4 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-text-on-accent">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 7.5h16" />
              <path d="M4 12h16" />
              <path d="M4 16.5h10" />
              <path d="M18 16.5h2" />
              <path d="M18 7.5v9" />
            </svg>
          </div>
          <div className="flex-1">
            <h1 className="text-xl font-title font-medium text-text-primary">{w.title}</h1>
            <p className="text-xs text-text-muted" aria-label={`Step ${w.step} of ${w.totalSteps}`}>
              Step {w.step} of {w.totalSteps}
            </p>
          </div>
        </div>

        {w.error && (
          <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            <p>{w.error}</p>
            {w.accountExists && (
              <a
                href="/login"
                className="mt-1 inline-block font-medium text-accent hover:underline"
              >
                Log in instead →
              </a>
            )}
          </div>
        )}

        {w.step === 1 && (
          <CredentialsStep
            name={w.name}
            setName={w.setName}
            email={w.email}
            setEmail={w.setEmail}
            password={w.password}
            setPassword={w.setPassword}
            confirmPassword={w.confirmPassword}
            setConfirmPassword={w.setConfirmPassword}
            submitting={w.submitting}
            googleAuthEnabled={w.googleAuthEnabled}
            onCancel={w.handleCancel}
            onGoogle={w.handleGoogle}
          />
        )}

        {w.step === 2 && (
          <VerifyStep
            email={w.email}
            code={w.code}
            setCode={w.setCode}
            submitting={w.submitting}
            onResend={w.handleResendCode}
            onBack={w.handleBack}
          />
        )}

        {w.step === 3 && (
          <PlanStep
            plan={w.plan}
            setPlan={w.setPlan}
            submitting={w.submitting}
            onBack={w.handleBack}
          />
        )}

        {w.step === 4 && w.stripeEnabled && (
          <>
            <p className="text-sm text-text-secondary">
              Add a card to start your{" "}
              <strong className="text-text-primary">
                {w.plan === "individual" ? "Individual" : "Team"}
              </strong>{" "}
              plan at {MONTHLY_RATE}.{" "}
              <strong className="text-text-primary">30-day money-back guarantee</strong> — cancel
              within 30 days for a full refund on subscription charges.
            </p>
            <p className="text-xs text-text-muted -mt-2">
              Service charge is non-refundable.
            </p>
            <PaymentStep
              plan={w.plan}
              intentToken={w.intentToken ?? ""}
              onCancel={() => { void w.handleBack(); }}
              onSubmittingChange={w.setSubmitting}
              onError={w.setError}
              onSuccess={w.handlePaymentSuccess}
              ctaLabel="Subscribe & continue"
            />
          </>
        )}

        {w.step === 5 && (
          <DoneStep
            name={w.name}
            email={w.email}
            plan={w.plan}
            error={w.error}
            submitting={w.submitting}
            requiresLogin={w.requiresLogin}
          />
        )}
      </form>
    </main>
  );
}
