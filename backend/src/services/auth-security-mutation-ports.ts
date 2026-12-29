export const AUTH_SECURITY_WRITES = ["create", "update", "updateMany", "delete", "deleteMany", "consumeOne", "incrementOne"] as const;
export type AuthSecurityWrite = typeof AUTH_SECURITY_WRITES[number];
export type AuthSecurityModel = "user" | "account" | "twoFactor";
/** Opaque Better Auth payload: never logged, persisted separately or decoded. */
export type AuthSecurityInput = Readonly<Record<string, unknown>>;
export interface AuthSecurityMutationPlan {
  readonly action: AuthSecurityWrite;
  readonly model: AuthSecurityModel;
  readonly selector: { readonly field: "id" | "userId" | "email"; readonly value: string } | null;
  readonly newOwnerId: string | null;
  readonly backupConsumption: { readonly factorId: string; readonly previousValue: string; readonly nextValue: string } | null;
}
/** Runs only a single database primitive under owner/security locks. Never an
 * HTTP dispatch, hook, provider request, email or interactive factor exchange. */
export interface AuthSecurityMutationPort {
  /** Serialize a pointer write with organization deletion without an epoch change. */
  updateSessionOrganization(selector: { field: 'id' | 'token'; value: string }, organizationId: string | null, input: AuthSecurityInput): Promise<unknown>;
  execute(plan: AuthSecurityMutationPlan, input: AuthSecurityInput): Promise<unknown>;
  /** MED-484: delete every session of one user in its own short primary
   *  transaction, owner row first, then that user's sessions in sorted id
   *  order (docs/design/session-revocation-lock-order.md). Resolves to the
   *  deleted count. Sessions carry no epoch trigger; nothing is advanced. */
  deleteUserSessions(userId: string): Promise<number>;
  /** MED-597: Better Auth's member and organization DELETEs, each in its own
   *  short primary transaction behind the canonical owner → organization →
   *  member → session-parent pre-lock (docs/design/session-revocation-lock-order.md).
   *  Each resolves to the deleted row count. Nothing is advanced. */
  deleteMember(memberId: string): Promise<number>;
  deleteOrganizationMembers(organizationId: string): Promise<number>;
  deleteOrganization(organizationId: string): Promise<number>;
}
