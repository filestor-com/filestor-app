import type { Stripe } from "@stripe/stripe-js";
import { loadStripe } from "@stripe/stripe-js";

const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";

/** Memoized loader so we don't re-fetch stripe.js on every step transition.
 *  Returns null when the publishable key isn't configured — callers should
 *  pre-check via /api/stripe/config so they don't even render the payment
 *  step in that case. */
let cached: Promise<Stripe | null> | null = null;

export function getStripe(): Promise<Stripe | null> {
  if (!PUBLISHABLE_KEY) {
    return Promise.resolve(null);
  }
  if (!cached) {
    cached = loadStripe(PUBLISHABLE_KEY);
  }
  return cached;
}
