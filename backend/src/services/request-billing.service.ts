import type { RequestBillingPort } from "./request-billing-ports";

export type RequestBillingErrorCode = "SUBSCRIPTION_REQUIRED" | "BILLING_CHECK_UNAVAILABLE";
export class RequestBillingError extends Error {
  constructor(readonly code: RequestBillingErrorCode) {
    super(code === "SUBSCRIPTION_REQUIRED"
      ? "Complete your subscription to access this workspace."
      : "Billing check is temporarily unavailable. Please try again in a moment.");
    this.name = "RequestBillingError";
  }
}

/** Unwired operation gate, deliberately separate from identity resolution.
 *  C/1 calls it AFTER scopes/static permissions for normal workspace routes.
 *  Explicit cleanup/metadata/recovery exceptions must be selected there;
 *  they do not call this gate and must retain billingAuthorized:false.
 *  No caller-controlled skip option or global billing rule exists here. */
export class RequestBillingService {
  constructor(private readonly billing: RequestBillingPort | null) {}

  async requireWorkspaceAccess<T extends { readonly organizationId: string }>(
    context: T,
  ): Promise<Omit<T, "billingAuthorized"> & { readonly billingAuthorized: true }> {
    // Capture the target before awaiting billing. Even a mutable legacy
    // context cannot turn an org-A verdict into an org-B authorization.
    const resolved = { ...context };
    let blocked: boolean;
    try {
      if (!resolved.organizationId || !this.billing) throw new Error("Missing billing boundary");
      blocked = await this.billing.requiresSubscription(resolved.organizationId);
      if (typeof blocked !== "boolean") throw new Error("Invalid billing verdict");
    } catch {
      throw new RequestBillingError("BILLING_CHECK_UNAVAILABLE");
    }
    if (blocked) throw new RequestBillingError("SUBSCRIPTION_REQUIRED");
    return Object.freeze({ ...resolved, billingAuthorized: true as const });
  }
}
