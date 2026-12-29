import type { AuthSecurityInput, AuthSecurityModel, AuthSecurityMutationPlan, AuthSecurityMutationPort, AuthSecurityWrite } from "./auth-security-mutation-ports";

export class AuthSecurityMutationError extends Error {
  constructor() { super("Authentication security state unavailable"); this.name = "AuthSecurityMutationError"; }
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const own = (value: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0;
/** One exact `field = value` clause and nothing else; anything broader fails closed. */
function exactSelector(where: unknown, field: string): string {
  if (!Array.isArray(where) || where.length !== 1 || !object(where[0])) throw new AuthSecurityMutationError();
  const clause = where[0];
  if (Object.keys(clause).some(key => !["field", "value", "operator", "connector"].includes(key))
    || clause.field !== field || (clause.operator !== undefined && clause.operator !== "eq")
    || (clause.connector !== undefined && clause.connector !== "AND") || !id(clause.value)) throw new AuthSecurityMutationError();
  return clause.value;
}

/** Selects the narrow, source-reviewed mutation boundary. This does not verify
 * passwords/MFA, decrypt stored secrets, or establish issuance provenance. */
export class AuthSecurityMutationService {
  constructor(private readonly repository: AuthSecurityMutationPort) {}

  plan(action: AuthSecurityWrite, input: AuthSecurityInput): AuthSecurityMutationPlan | null {
    if (!["user", "account", "twoFactor"].includes(String(input.model))) return null;
    const model = input.model as AuthSecurityModel;
    const values = input[action === "create" ? "data" : action === "incrementOne" ? "set" : "update"];
    if (values !== undefined && !object(values)) throw new AuthSecurityMutationError();
    let selector: AuthSecurityMutationPlan["selector"] = null;
    if (action !== "create") {
      if (!Array.isArray(input.where) || !input.where.length || input.where.some(clause => !object(clause)
        || (clause.connector !== undefined && clause.connector !== "AND"))) throw new AuthSecurityMutationError();
      const allowed = model === "user" ? ["id", "email"] : ["id", "userId"];
      for (const field of allowed) {
        const matches = input.where.filter(clause => clause.field === field && (clause.operator === undefined || clause.operator === "eq")
          && clause.mode !== "insensitive" && id(clause.value));
        if (matches.length === 1) { selector = { field: field as "id" | "userId" | "email", value: matches[0].value }; break; }
      }
      // Unknown/broad predicates cannot safely prelock their future owners.
      if (!selector) throw new AuthSecurityMutationError();
    }
    let newOwnerId: string | null = null;
    if (model !== "user" && object(values) && own(values, "userId")) {
      if (!id(values.userId)) throw new AuthSecurityMutationError();
      newOwnerId = values.userId;
    }
    if (action === "create" && model !== "user" && !newOwnerId) throw new AuthSecurityMutationError();
    // User rekeying is unsupported by current FK contracts and auth writers.
    if (action !== "create" && object(values) && own(values, "id")
      && (selector?.field !== "id" || values.id !== selector.value)) throw new AuthSecurityMutationError();

    let backupConsumption: AuthSecurityMutationPlan["backupConsumption"] = null;
    if (model === "twoFactor" && action === "incrementOne" && object(input.increment) && Object.keys(input.increment).length === 0
      && object(input.set) && Object.keys(input.set).length === 1 && own(input.set, "backupCodes") && id(input.set.backupCodes)
      && Array.isArray(input.where) && input.where.length === 2) {
      const exact = input.where.every(clause => object(clause) && Object.keys(clause).every(key => ["field", "value", "operator", "connector"].includes(key))
        && (clause.operator === undefined || clause.operator === "eq") && (clause.connector === undefined || clause.connector === "AND") && id(clause.value));
      const ids = input.where.filter(clause => clause.field === "id");
      const previous = input.where.filter(clause => clause.field === "backupCodes");
      if (exact && ids.length === 1 && previous.length === 1 && previous[0].value !== input.set.backupCodes) {
        backupConsumption = { factorId: ids[0].value, previousValue: previous[0].value, nextValue: input.set.backupCodes };
      }
    }
    return { action, model, selector, newOwnerId, backupConsumption };
  }

  /** MED-484: the exact same-user selector of Better Auth's bulk session
   *  `deleteMany` (`deleteUserSessions`, `deleteUser`). The only other pinned
   *  shape, `token IN (...)`, belongs to the unconfigured multi-session
   *  plugin; it and every broader predicate cannot be prelocked by owner and
   *  fail closed instead of silently running the unordered DELETE. */
  sessionOwner(where: unknown): string {
    return exactSelector(where, "userId");
  }

  async updateSessionOrganization(input: AuthSecurityInput): Promise<unknown> {
    if (!object(input.update) || !own(input.update, 'activeOrganizationId')
      || Object.keys(input.update).some(key => !['activeOrganizationId', 'updatedAt'].includes(key))) throw new AuthSecurityMutationError();
    const organizationId = input.update.activeOrganizationId;
    if (organizationId !== null && !id(organizationId)) throw new AuthSecurityMutationError();
    const field = Array.isArray(input.where) && input.where[0]?.field === 'token' ? 'token' : 'id';
    const value = exactSelector(input.where, field);
    try { return await this.repository.updateSessionOrganization({ field, value }, organizationId, input); }
    catch { throw new AuthSecurityMutationError(); }
  }

  async revokeUserSessions(userId: string): Promise<number> {
    try { return await this.repository.deleteUserSessions(userId); }
    catch { throw new AuthSecurityMutationError(); } // Driver errors embed SQL parameters.
  }

  /** MED-597: Better Auth 1.6.22's only member and organization DELETE shapes
   *  (`organization/adapter.mjs` `deleteMember` and `deleteOrganization`):
   *  member by `id`, members by `organizationId`, organization by `id`. Each
   *  runs behind the ordered pre-lock. Any other shape cannot be owner-prelocked
   *  and fails closed before any database access. `delete` resolves to
   *  undefined, as the adapter factory's `delete` does. */
  async deleteMembership(action: "delete" | "deleteMany", model: "member" | "organization", where: unknown): Promise<number | undefined> {
    const run = action === "delete" && model === "member" ? this.repository.deleteMember.bind(this.repository, exactSelector(where, "id"))
      : action === "deleteMany" && model === "member" ? this.repository.deleteOrganizationMembers.bind(this.repository, exactSelector(where, "organizationId"))
        : action === "delete" && model === "organization" ? this.repository.deleteOrganization.bind(this.repository, exactSelector(where, "id"))
          : null;
    if (!run) throw new AuthSecurityMutationError();
    let deleted: number;
    try { deleted = await run(); }
    catch { throw new AuthSecurityMutationError(); } // Driver errors embed SQL parameters.
    return action === "deleteMany" ? deleted : undefined;
  }

  async execute(plan: AuthSecurityMutationPlan, input: AuthSecurityInput): Promise<unknown> {
    try { return await this.repository.execute(plan, input); }
    catch { // Drizzle errors can embed credential-shaped SQL parameters.
      throw new AuthSecurityMutationError();
    }
  }
}
