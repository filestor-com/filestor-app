import type { AccountOrganizationRecord } from '../../services/account-organization-ports';

export function presentDeletedSessionOrganization(row: AccountOrganizationRecord) {
  return { id: row.id, name: row.name, slug: row.slug, logo: row.logo, createdAt: row.createdAt, metadata: row.metadata };
}
