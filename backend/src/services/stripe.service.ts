// Stripe service facade. The implementation is split across four
// focused siblings — this module re-exports all of them so the ~30
// existing `from "./stripe.service"` import sites keep working:
//
//   stripe-shared.service.ts       — client/config plumbing, plan↔price
//                                    mapping, pure readers over Stripe
//                                    payload shapes
//   stripe-checkout.service.ts     — Checkout Session create/attach,
//                                    signup welcome receipt
//   stripe-subscription.service.ts — subscription mirror, portal,
//                                    cancel/change/reactivate, refunds,
//                                    transactions, billing gates
//   stripe-webhook.service.ts      — signature verification, event
//                                    handler, claim/lease lifecycle
//
// Dependency direction: shared ← subscription ← checkout, and
// shared + subscription ← webhook. No cycles.
export * from "./stripe-shared.service";
export * from "./stripe-checkout.service";
export * from "./stripe-subscription.service";
export * from "./stripe-webhook.service";

/** Re-export Stripe's type aliases so route handlers don't all need to
 *  import the SDK themselves. */
import type Stripe from "stripe";
export type { Stripe };
