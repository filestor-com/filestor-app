"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCheckout } from "@stripe/react-stripe-js/checkout";
import { useBillingActions } from "@/lib/hooks";
import type { Plan } from "@/lib/plan";

export function useSignupCheckoutSession(intentToken: string, plan: Plan) {
  const billing = useBillingActions();
  const scope = JSON.stringify([intentToken, plan]);
  const [state, setState] = useState<{
    scope: string; clientSecret: string | null; sessionId: string | null; initError: string | null;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    billing.checkoutSessionForSignup({ intentToken, plan }).then((result) => {
      if (!cancelled) setState({ scope, ...result, initError: null });
    }).catch((error) => {
      if (!cancelled) setState({ scope, clientSecret: null, sessionId: null, initError: error?.message ?? "Couldn't start checkout" });
    });
    return () => { cancelled = true; };
  }, [intentToken, plan, scope]);
  return state?.scope === scope ? state : { clientSecret: null, sessionId: null, initError: null };
}

type PaymentCallbacks = {
  sessionId: string;
  onSubmittingChange: (submitting: boolean) => void;
  onError: (message: string) => void;
  onSuccess: (sessionId: string) => void | Promise<void>;
};

export function useCheckoutPayment(props: PaymentCallbacks) {
  const checkoutResult = useCheckout();
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const callbacks = useRef(props);
  useLayoutEffect(() => { callbacks.current = props; }, [props]);
  useLayoutEffect(() => {
    setSubmitting(false);
    return () => {
      generation.current++;
      if (pending.current) callbacks.current.onSubmittingChange(false);
      pending.current = false;
    };
  }, [props.sessionId]);

  const checkout = checkoutResult.type === "success" ? checkoutResult.checkout : null;
  const total = checkout?.tax.status === "ready" ? checkout.total.total.amount : null;
  const isReady = Boolean(total && checkout?.canConfirm);

  async function submit() {
    if (!checkout || !isReady || pending.current) return;
    const started = generation.current;
    const current = () => started === generation.current;
    pending.current = true;
    setSubmitting(true);
    props.onSubmittingChange(true);
    try {
      // Preserve inline completion; Stripe redirects only for required 3DS.
      const result = await checkout.confirm({ redirect: "if_required" });
      if (!current()) return;
      if (result.type === "error") {
        callbacks.current.onError(result.error?.message ?? "Card couldn't be confirmed");
        return;
      }
      await callbacks.current.onSuccess(props.sessionId);
    } catch (error) {
      if (current()) callbacks.current.onError((error as Error)?.message ?? "Payment failed");
    } finally {
      if (current()) {
        pending.current = false;
        setSubmitting(false);
        callbacks.current.onSubmittingChange(false);
      }
    }
  }

  return {
    submitting, submit,
    isReady, total,
    initFailure: checkoutResult.type === "error" ? checkoutResult.error.message : null,
  };
}
