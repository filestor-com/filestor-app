import type {
  AccountOrganizationCreateDto, AccountOrganizationDto, AccountOrganizationListDto, AccountOrganizationSlugCheckDto,
} from "../../../shared/src/account-organizations";
import type { AccountOrganizationCreated, AccountOrganizationRecord } from "../../services/account-organization-ports";

/** Field-by-field projection: never a row spread, so no Stripe or future column leaks. */
export function presentAccountOrganization(row: AccountOrganizationRecord): AccountOrganizationDto {
  return { id: row.id, name: row.name, slug: row.slug, logo: row.logo, createdAt: row.createdAt.toISOString(), metadata: row.metadata };
}

export function presentAccountOrganizations(rows: readonly AccountOrganizationRecord[]): AccountOrganizationListDto {
  return { organizations: rows.map(presentAccountOrganization) };
}

export function presentAccountOrganizationSlugCheck(available: boolean): AccountOrganizationSlugCheckDto {
  return { available };
}

export function presentAccountOrganizationCreated(created: AccountOrganizationCreated): AccountOrganizationCreateDto {
  return {
    organization: presentAccountOrganization(created.organization),
    membership: { id: created.membership.id, role: "owner", createdAt: created.membership.createdAt.toISOString() },
  };
}
