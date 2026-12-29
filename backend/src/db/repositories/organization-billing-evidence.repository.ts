import type { DbExecutor } from "../executor";
import type { OrganizationDeletionBillingEvidence } from "../../services/organization-mutation-ports";

/** Reads workspace-deletion billing evidence on the caller's executor
 *  (docs/design/api-token-organization-mutations.md §7.4). Local database only:
 *  it runs inside the deletion transaction, under the organization lock that
 *  every per-organization billing writer's row UPDATE also needs. */
export type OrganizationBillingEvidenceReader = (db: DbExecutor, organizationId: string) => Promise<OrganizationDeletionBillingEvidence>;

/** Explicit refusal fixture retained for tests and conservative callers. Production
 * roots bind OrganizationBillingEvidenceService to executor-scoped facts after
 * MED-489 coordination. No provider action is performed by either reader. */
export const readUnverifiedOrganizationBillingEvidence: OrganizationBillingEvidenceReader = async () => "unverified";
