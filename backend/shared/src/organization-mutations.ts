/** F/2 token-native bound-organization mutation contracts
 *  (docs/design/api-token-organization-mutations.md). Browser-safe: no server,
 *  auth-library or database types. */
import type { AccountOrganizationDto } from "./account-organizations";

/** The bound organization after a name/slug update: the same explicit
 *  projection as F/1 and F/3, never Stripe columns, roles or counts. */
export interface OrganizationSettingsDto { organization: AccountOrganizationDto }

/** The closed update body: at least one member, each in F/3's create grammar. */
export interface OrganizationSettingsUpdateInput { name?: string; slug?: string }
