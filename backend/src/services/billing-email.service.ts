/**
 *  Transactional billing emails: payment receipts, renewal receipts, and
 *  cancellation confirmations. Each sender is called from a Stripe webhook
 *  handler after the local DB mirror has been updated; failures log loudly
 *  but never throw upward — Stripe will retry the parent event, and we'd
 *  rather not double-charge or double-cancel because an email blip
 *  rejected a webhook.
 *
 *  Receipt and cancellation emails carry a link to the Stripe-hosted
 *  invoice page when one is available. The hosted URL is a public-tokened
 *  endpoint (Stripe identifies the invoice via opaque token in the URL),
 *  so it's safe to embed in mail without recipient auth checks.
 */

import { sendEmail, EmailDispatcherUnconfiguredError } from "./email-dispatcher.service";
import {
  renderCancellationEmail,
  renderDowngradeCancelledEmail,
  renderDowngradeScheduledEmail,
  renderPaymentReceiptEmail,
} from "./email-templates.service";
import type { Stripe } from "./stripe.service";
import type { BillingMutationDiagnostic } from "./billing-mutation-diagnostics";

/** Payment receipt — fired from `invoice.payment_succeeded`. Covers both
 *  the initial subscription invoice and every renewal cycle. */
export async function sendPaymentReceiptEmail(params: {
  to: string;
  customerName: string | null;
  invoice: Stripe.Invoice;
  isInitialPayment: boolean;
  isPlanChange?: boolean;
}): Promise<void> {
  const inv = params.invoice;
  const rendered = renderPaymentReceiptEmail({
    customerName: params.customerName,
    amountPaid: inv.amount_paid ?? 0,
    currency: inv.currency ?? "usd",
    invoiceNumber: inv.number ?? null,
    invoiceCreated: inv.created ?? 0,
    hostedInvoiceUrl: inv.hosted_invoice_url ?? null,
    isInitialPayment: params.isInitialPayment,
    isPlanChange: params.isPlanChange,
  });
  try {
    await sendEmail({
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
  } catch (err) {
    if (err instanceof EmailDispatcherUnconfiguredError) {
      // Self-hosted installs without an email backend — log and move on,
      // don't surface as a webhook failure.
      console.warn("Skipping payment-receipt email: dispatcher unconfigured", { to: params.to });
      return;
    }
    console.error("Payment-receipt email failed", { to: params.to, invoice: inv.id, err });
  }
}

/** Cancellation confirmation — fired from `customer.subscription.updated`
 *  when `cancel_at_period_end` first flips true, OR from
 *  `customer.subscription.deleted` for immediate cancellations. Includes
 *  the access-ends date and a pointer to the most recent invoice (which
 *  will also show the refund if one was issued under the 30-day
 *  guarantee). */
export async function sendCancellationEmail(params: {
  to: string;
  customerName: string | null;
  /** Most recent invoice URL, if any — gives the customer a single page
   *  where they can see the original charge plus any refund the
   *  cancellation triggered. Null if no invoice exists yet. */
  latestInvoiceUrl: string | null;
  /** Unix epoch seconds for the subscription's current_period_end. The
   *  customer keeps access through this date. */
  accessEndsAtEpochSeconds: number | null;
}): Promise<void> {
  const rendered = renderCancellationEmail({
    customerName: params.customerName,
    latestInvoiceUrl: params.latestInvoiceUrl,
    accessEndsAtEpochSeconds: params.accessEndsAtEpochSeconds,
  });
  try {
    await sendEmail({
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
  } catch (err) {
    if (err instanceof EmailDispatcherUnconfiguredError) {
      console.warn("Skipping cancellation email: dispatcher unconfigured", { to: params.to });
      return;
    }
    console.error("Cancellation email failed", { to: params.to, err });
  }
}

/** Downgrade scheduling confirmation — sent immediately when Team →
 * Individual is scheduled for the next billing cycle. */
export async function sendDowngradeScheduledEmail(params: {
  to: string;
  effectiveAt: string;
}, diagnostic?: BillingMutationDiagnostic): Promise<void> {
  const rendered = renderDowngradeScheduledEmail({
    effectiveAt: params.effectiveAt,
  });
  try {
    await sendEmail({
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
  } catch (err) {
    if (err instanceof EmailDispatcherUnconfiguredError) {
      if (diagnostic) diagnostic("BILLING_DOWNGRADE_EMAIL_UNCONFIGURED");
      else console.warn("Skipping downgrade-scheduled email: dispatcher unconfigured", { to: params.to });
      return;
    }
    if (diagnostic) diagnostic("BILLING_DOWNGRADE_EMAIL_FAILED");
    else console.error("Downgrade-scheduled email failed", { to: params.to, err });
  }
}

/** Downgrade cancellation confirmation — sent immediately when a previously
 * scheduled Team → Individual downgrade is cancelled. */
export async function sendDowngradeCancelledEmail(params: {
  to: string;
  effectiveAt: string;
}, diagnostic?: BillingMutationDiagnostic): Promise<void> {
  const rendered = renderDowngradeCancelledEmail({
    effectiveAt: params.effectiveAt,
  });
  try {
    await sendEmail({
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
  } catch (err) {
    if (err instanceof EmailDispatcherUnconfiguredError) {
      if (diagnostic) diagnostic("BILLING_DOWNGRADE_CANCEL_EMAIL_UNCONFIGURED");
      else console.warn("Skipping downgrade-cancelled email: dispatcher unconfigured", { to: params.to });
      return;
    }
    if (diagnostic) diagnostic("BILLING_DOWNGRADE_CANCEL_EMAIL_FAILED");
    else console.error("Downgrade-cancelled email failed", { to: params.to, err });
  }
}
