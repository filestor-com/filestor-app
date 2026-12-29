"use client";

import { useMemo } from "react";
import { BillingAddressElement, CheckoutElementsProvider, PaymentElement } from "@stripe/react-stripe-js/checkout";
import type { Appearance } from "@stripe/stripe-js";
import { useCheckoutPayment, useSignupCheckoutSession } from "./use-payment";
import { getStripe } from "@/lib/stripe";
import type { Plan } from "@/lib/plan";

type PaymentStepProps = {
  /** Selected plan tier — feeds the backend
   *  `POST /api/stripe/checkout-session-signup` call that mints the session. */
  plan: Plan;
  /** Opaque pre-auth signup intent. Both email/password and Google paths
   *  reach checkout with this proof; no Better Auth session exists yet. */
  intentToken: string;
  onCancel: () => void;
  onSubmittingChange: (submitting: boolean) => void;
  onError: (message: string) => void;
  /** Fires after `checkout.confirm()` succeeds inline (no redirect).
   *  Receives the Stripe Checkout Session id so the parent wizard can
   *  complete the signup intent and mint the account/session. */
  onSuccess: (sessionId: string) => void | Promise<void>;
  /** When true, the Continue button label switches to "Subscribe" to
   *  reflect that the next action charges the card. */
  ctaLabel: string;
};

/** Checkout-Session-backed payment step. Fetches a Checkout Session's
 *  client_secret from the backend (Stripe ui_mode: "elements"), wraps the
 *  PaymentElement in `<CheckoutElementsProvider>`, and finalizes via
 *  `useCheckout().confirm()` — Stripe handles customer ↔ subscription
 *  creation and payment-method attach atomically. */
export function PaymentStep(props: PaymentStepProps) {
  const { clientSecret, sessionId, initError } = useSignupCheckoutSession(props.intentToken, props.plan);

  // Match the wizard's styling so PaymentElement doesn't look like a
  // foreign widget glued onto the form.
  const appearance: Appearance = useMemo(
    () => ({
      theme: "stripe",
      variables: {
        colorPrimary: "#2563eb",
        fontFamily: "system-ui, sans-serif",
        spacingUnit: "4px",
        borderRadius: "8px",
      },
    }),
    [],
  );

  if (initError) {
    return (
      <div className="flex flex-1 flex-col gap-4">
        <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
          {initError}
        </div>
        <button
          type="button"
          onClick={props.onCancel}
          className="mt-auto rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover"
        >
          Back
        </button>
      </div>
    );
  }

  if (!clientSecret) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-text-secondary">
        Preparing checkout…
      </div>
    );
  }

  return (
    <CheckoutElementsProvider
      key={sessionId}
      stripe={getStripe()}
      options={{ clientSecret, elementsOptions: { appearance } }}
    >
      <CheckoutForm
        sessionId={sessionId!}
        onCancel={props.onCancel}
        onSubmittingChange={props.onSubmittingChange}
        onError={props.onError}
        onSuccess={props.onSuccess}
        ctaLabel={props.ctaLabel}
      />
    </CheckoutElementsProvider>
  );
}

type CheckoutFormProps = Omit<
  PaymentStepProps,
  "plan" | "intentToken"
> & {
  /** The sessionId from the parent's checkoutSessionForSignup call. */
  sessionId: string;
};

function CheckoutForm(props: CheckoutFormProps) {
  const { submitting, isReady, initFailure, total, submit } = useCheckoutPayment(props);

  return (
    <div className="flex flex-1 flex-col gap-4">
      {initFailure && (
        <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
          {initFailure}
        </div>
      )}
      <BillingAddressElement id="billing-address" />
      <PaymentElement
        id="payment-details"
        options={{
          // Suppress Stripe Link entirely. Link is Stripe's cross-merchant
          // wallet ("save for faster checkout"); it's useful for e-commerce
          // checkouts spread across many sites but confusing in a B2B SaaS
          // signup where the customer is creating a long-lived account
          // with us. Apple Pay / Google Pay are also off for the same
          // single-merchant-subscription reason.
          wallets: { applePay: "never", googlePay: "never" },
        }}
      />
      <p className="text-sm font-medium text-text-primary" aria-live="polite">
        {total ? `Total due today including applicable tax: ${total}` : "Enter your billing address to calculate tax."}
      </p>
      <div className="mt-auto flex gap-2">
        <button
          type="button"
          onClick={props.onCancel}
          disabled={submitting}
          className="flex-1 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover disabled:opacity-60"
        >
          Back
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={submitting || !isReady}
          className="flex-1 rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {submitting ? "Subscribing…" : props.ctaLabel}
        </button>
      </div>
    </div>
  );
}
