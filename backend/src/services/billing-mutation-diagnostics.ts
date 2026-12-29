/** Per-call diagnostics for the enumerated I/3 helper boundaries only.
 * Never pass an exception, address, identifier, URL or request into this sink. */
export type BillingMutationDiagnosticCode =
  | 'BILLING_REACTIVATION_UNCERTAIN' | 'BILLING_SCHEDULE_LOOKUP_FAILED'
  | 'BILLING_DOWNGRADE_EMAIL_FAILED' | 'BILLING_DOWNGRADE_EMAIL_UNCONFIGURED'
  | 'BILLING_DOWNGRADE_CANCEL_EMAIL_FAILED' | 'BILLING_DOWNGRADE_CANCEL_EMAIL_UNCONFIGURED'
  | 'BILLING_AUDIT_FAILED';
export type BillingMutationDiagnostic = (code: BillingMutationDiagnosticCode) => void;

/** Fixed server-owned sink. Logging can never change or delay billing results. */
export const billingMutationDiagnostic: BillingMutationDiagnostic = (code) => {
  try { console.warn(code); } catch { /* Diagnostics are best effort. */ }
};

/** Observe the complete helper promise, including render failures before its
 * send catch. Delivery never gates billing success and never replays a mutation. */
export function observeBillingNotification(promise: Promise<void>, diagnostic: BillingMutationDiagnostic,
  code: BillingMutationDiagnosticCode): void {
  void promise.catch(() => { try { diagnostic(code); } catch {} });
}
