import type { DBAdapter } from "better-auth/adapters";
import { AUTH_SECURITY_WRITES } from "../services/auth-security-mutation-ports";
import type { AuthSecurityInput } from "../services/auth-security-mutation-ports";
import type { AuthSecurityMutationService } from "../services/auth-security-mutation.service";

/** Preserve pinned Better Auth's nontransactional dispatch. Each relevant DB
 * primitive is transaction-bound; no provider/email/hook enters that UoW. */
export function withSecurityEpochAdapter(base: DBAdapter, service: AuthSecurityMutationService): DBAdapter {
  if (typeof base.options?.adapterConfig.transaction === "function") throw new Error("Unsupported auth dispatch transaction");
  const wrapped = { ...base };
  for (const action of AUTH_SECURITY_WRITES) {
    const original = base[action] as (input: never) => Promise<unknown>;
    Object.defineProperty(wrapped, action, { value: async (input: AuthSecurityInput) => {
      if (action === 'update' && input.model === 'session' && input.update !== null && typeof input.update === 'object'
        && Object.hasOwn(input.update, 'activeOrganizationId')) {
        return service.updateSessionOrganization(structuredClone(input));
      }
      // MED-484: Better Auth's bulk session revocation (revoke-sessions,
      // change-password revokeOtherSessions, admin ban/update/revoke/remove,
      // reset/deleteUser when enabled) runs owner-ordered in its own primary
      // transaction. Single-row session primitives still pass through.
      if (action === "deleteMany" && input.model === "session") {
        return service.revokeUserSessions(service.sessionOwner(structuredClone(input.where)));
      }
      // MED-597: Better Auth's member removal (remove-member, leave) and
      // organization deletion run owner → organization → member → session
      // parents first, in their own primary transactions. Member and
      // organization creates and updates still pass through.
      if ((action === "delete" || action === "deleteMany") && (input.model === "member" || input.model === "organization")) {
        return service.deleteMembership(action, input.model, structuredClone(input.where));
      }
      if (!service.plan(action, input)) return original.call(base, input as never);
      const snapshot = structuredClone(input);
      return service.execute(service.plan(action, snapshot)!, snapshot);
    } });
  }
  // Existing factory transaction:false is fn(adapter), not a real DB UoW.
  // Keep wrapped writes inside that fallback, including server-only callers.
  wrapped.transaction = async work => work(wrapped);
  return wrapped;
}
