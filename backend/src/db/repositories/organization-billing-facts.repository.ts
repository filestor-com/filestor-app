import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../executor';
import type { OrganizationBillingFacts, OrganizationBillingFactsPort } from '../../services/organization-billing-evidence.service';

export class DrizzleOrganizationBillingFactsRepository implements OrganizationBillingFactsPort {
  constructor(private readonly db: DbExecutor) {}
  async read(organizationId: string): Promise<OrganizationBillingFacts | null> {
    const organization = await this.db.execute<{ complete: boolean }>(sql`SELECT billing_history_complete AS complete FROM organization WHERE id=${organizationId}`);
    if (!organization.rows[0]) return null;
    const handoffs = await this.db.execute<{ state: string }>(sql`SELECT DISTINCT state FROM organization_billing_handoff WHERE organization_id=${organizationId}`);
    const subscriptions = await this.db.execute<{ id: string; status: string | null }>(sql`SELECT provider_id AS id, status FROM organization_billing_association WHERE organization_id=${organizationId} AND kind='subscription'`);
    return { complete: organization.rows[0].complete, handoffStates: handoffs.rows.map(row => row.state), subscriptions: subscriptions.rows };
  }
}
