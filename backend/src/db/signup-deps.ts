import { prepareSessionDelivery } from "../middleware/session-cookie";
import { getDb } from "./database";
import { DrizzleAppSettingsRepository } from "./repositories/app-settings.repository";
import { DrizzleAuthProvisioningRepository } from "./repositories/auth-provisioning.repository";
import { DrizzleAuthReadRepository } from "./repositories/auth-read.repository";
import { DrizzleInvitationAcceptanceTokenRepository } from "./repositories/invitation-acceptance-token.repository";
import { DrizzleOrganizationRepository } from "./repositories/organization.repository";
import { DrizzleSignupRepository } from "./repositories/signup.repository";
import { DrizzleUnitOfWork } from "./unit-of-work";
import type { SignupDeps } from "../services/signup-ports";

/** Composition-root factory for the signup slice's dependency bundle.
 *  The module-function services and thin route handlers all take this
 *  as their first parameter. Tests can hand-roll a `SignupDeps` over
 *  fakes; production + the test harness call this. */
export function makeSignupDeps(): SignupDeps {
  const db = getDb();
  return {
    sessionDelivery: { prepare: prepareSessionDelivery },
    signup: new DrizzleSignupRepository(db),
    authRead: new DrizzleAuthReadRepository(db),
    provisioning: new DrizzleAuthProvisioningRepository(db),
    appSettings: new DrizzleAppSettingsRepository(db),
    orgs: new DrizzleOrganizationRepository(db),
    provisionTx: new DrizzleUnitOfWork(db, (tx) => ({
      provisioning: new DrizzleAuthProvisioningRepository(tx),
      orgs: new DrizzleOrganizationRepository(tx),
      signup: new DrizzleSignupRepository(tx),
    })),
    invitationTokens: new DrizzleInvitationAcceptanceTokenRepository(db),
  };
}
