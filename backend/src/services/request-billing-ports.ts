/** Same service-owned check used by the session auth macro. Composition
 *  binds requiresSubscription(stripeDeps, organizationId), never a provider
 *  call, another workspace or the weaker file-write-only billing rule. */
export interface RequestBillingPort {
  requiresSubscription(organizationId: string): Promise<boolean>;
}
