import type { OrganizationDeletionBillingEvidence } from './organization-mutation-ports';

export interface OrganizationBillingFacts {
  complete: boolean;
  handoffStates: readonly string[];
  subscriptions: readonly { id: string; status: string | null }[];
}
export interface OrganizationBillingFactsPort {
  read(organizationId: string): Promise<OrganizationBillingFacts | null>;
}

/** Local historical evidence only. No provider cancellation or completeness inference. */
export class OrganizationBillingEvidenceService {
  constructor(private readonly facts: OrganizationBillingFactsPort) {}
  async read(organizationId: string): Promise<OrganizationDeletionBillingEvidence> {
    const facts = await this.facts.read(organizationId);
    if (!facts?.complete || facts.handoffStates.some(state => !['failed', 'expired', 'completed'].includes(state))) return 'unverified';
    const known = new Set(facts.subscriptions.map(row => row.id));
    for (const row of facts.subscriptions) {
      if (row.status === 'canceled' || row.status === 'incomplete_expired') known.delete(row.id);
    }
    return known.size === 0 ? 'ended' : 'unverified';
  }
}
