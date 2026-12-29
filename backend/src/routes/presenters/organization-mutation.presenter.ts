import type { OrganizationSettingsDto } from "../../../shared/src/organization-mutations";
import type { AccountOrganizationRecord } from "../../services/account-organization-ports";
import { presentAccountOrganization } from "./account-organization.presenter";

/** The bound organization after an update: F/3's field-by-field projection. */
export function presentOrganizationSettings(row: AccountOrganizationRecord): OrganizationSettingsDto {
  return { organization: presentAccountOrganization(row) };
}
