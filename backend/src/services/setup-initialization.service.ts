import { DomainError } from "./errors";
import { markUserEmailVerified, rollbackProvisionedUser } from "./session-provisioning.service";
import { anyOrganizationExists, userBelongsToAnyOrg, countRegisteredUsers, verifySetupToken, tryClaimSetup, consumeSetupToken, releaseSetupClaim, type SetupDeps } from "./setup.service";

export type SetupEntity = { id: string; [key: string]: unknown };
export type InitialSetupInput = {
  email: string; username: string; password: string; organizationName: string; setupToken?: string;
};

export interface SetupAuthPort {
  signUp(input: Pick<InitialSetupInput, "email" | "username" | "password">): Promise<SetupEntity>;
  signIn(input: Pick<InitialSetupInput, "username" | "password">): Promise<void>;
  createOrganization(userId: string, name: string, slug: string): Promise<SetupEntity>;
  activateOrganization(organizationId: string): Promise<void>;
}

export interface SetupFinalizeAuthPort extends Pick<SetupAuthPort, "createOrganization" | "activateOrganization"> {
  currentUser(): Promise<SetupEntity | null>;
}

export class SetupFailure extends DomainError {
  constructor(message: string, statusCode: number, readonly code?: string) { super(message, statusCode); }
}
/** A rejected auth operation, distinct from an unexpected thrown failure. */
export class SetupAuthRejected extends SetupFailure {}

// In-process mutex for the setup endpoint. The DB transaction alone can't
// span the full async workflow, so we use a promise chain to serialize
// concurrent setup requests within this process.
let setupLock: Promise<void> = Promise.resolve();

export async function withSetupLock<T>(work: () => Promise<T>): Promise<T> {
  let releaseLock: () => void;
  const previous = setupLock;
  setupLock = new Promise((resolve) => { releaseLock = resolve; });
  await previous;
  try {
    return await work();
  } finally {
    releaseLock!();
  }
}

export function setupOrganizationSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || `org-${crypto.randomUUID().slice(0, 8)}`;
}

export class SetupInitializationService {
  constructor(private readonly deps: SetupDeps) {}

  finalize(input: { organizationName: string; setupToken?: string }, auth: SetupFinalizeAuthPort) {
    return withSetupLock(async () => {
      const user = await auth.currentUser();
      if (!user) throw new SetupFailure("Authentication required", 401);
      if (await userBelongsToAnyOrg(this.deps, user.id)) throw new SetupFailure("User already belongs to an organization", 409);
      if (await anyOrganizationExists(this.deps)) throw new SetupFailure("Setup already completed", 409);
      if (!(await verifySetupToken(this.deps, input.setupToken))) {
        throw new SetupFailure("Invalid setup token", 403, "SETUP_TOKEN_INVALID");
      }
      const organization = await auth.createOrganization(user.id, input.organizationName, setupOrganizationSlug(input.organizationName));
      try { await auth.activateOrganization(organization.id); } catch { /* Best effort after commit. */ }
      await consumeSetupToken(this.deps);
      return { user, organization };
    });
  }

  initialize(input: InitialSetupInput, auth: SetupAuthPort) {
    return withSetupLock(async () => {
      if (await countRegisteredUsers(this.deps) > 0) throw new SetupFailure("Setup already completed", 409);
      if (!(await verifySetupToken(this.deps, input.setupToken))) {
        throw new SetupFailure("Invalid setup token", 403, "SETUP_TOKEN_INVALID");
      }
      if (!(await tryClaimSetup(this.deps))) throw new SetupFailure("Setup already in progress", 409);
      try {
        const user = await auth.signUp(input);
        await markUserEmailVerified(this.deps, input.email);
        let organization: SetupEntity;
        try {
          await auth.signIn(input);
          organization = await auth.createOrganization(user.id, input.organizationName, setupOrganizationSlug(input.organizationName));
        } catch (error) {
          if (error instanceof SetupAuthRejected) await rollbackProvisionedUser(this.deps, user.id);
          throw error;
        }
        try { await auth.activateOrganization(organization.id); } catch { /* Best effort after commit. */ }
        await consumeSetupToken(this.deps);
        return { user, organization };
      } finally {
        await releaseSetupClaim(this.deps);
      }
    });
  }
}
