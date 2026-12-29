import { API_TOKEN_SCOPES } from "./api-token-ports";
import { backgroundTasks } from "./background-tasks";
import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "./audit.service";
import {
  ACCOUNT_MEMBERSHIP_AUDIT_ACTIONS, ACCOUNT_ORGANIZATION_AUDIT_ACTIONS, ACCOUNT_ORGANIZATION_DELETE_AUDIT_ACTIONS, ACCOUNT_SESSION_AUDIT_ACTIONS, ACTION_PROOF_AUDIT_ACTIONS, ACTION_PROOF_TOKEN_ACTOR_ACTIONS, PLATFORM_AUDIT_PERMISSIONS, PUBLISHING_AUDIT_ACTIONS, PUBLISHING_DOMAIN_AUDIT_ACTIONS,
  PUBLISHING_IDENTITY_AUDIT_ACTIONS, SECURITY_AUDIT_FAILURES,
} from "./security-audit-ports";
import type {
  AccountSecurityAuditEmit, PlatformAuditAuthority, PlatformSecurityAuditEmit,
  SecurityAuditActor, SecurityAuditClockPort, SecurityAuditRecord,
  SecurityAuditRepositoryPort, SecurityAuditRetentionPort, SecurityAuditTasksPort,
} from "./security-audit-ports";
import { API_TOKEN_ACTION_OPERATIONS, isApiTokenPlatformActionOperation } from "../../shared/src/api-tokens";

const PUBLIC_ID = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const SCOPES = new Set<string>(API_TOKEN_SCOPES);
const TOKEN_ACTIONS = new Set(["api_token.create", "api_token.rename", "api_token.revoke", "api_token.revoke_all"]);
const ACTION_PROOF_ACTIONS = new Set<string>(ACTION_PROOF_AUDIT_ACTIONS);
const ACTION_PROOF_TOKEN_ACTORS = new Set<string>(ACTION_PROOF_TOKEN_ACTOR_ACTIONS);
// H/2, H/3 and F/3 success-only, payload-free account events.
const PUBLISHING_ACTIONS = new Set<string>([...PUBLISHING_AUDIT_ACTIONS, ...PUBLISHING_DOMAIN_AUDIT_ACTIONS, ...ACCOUNT_ORGANIZATION_AUDIT_ACTIONS,
  ...ACCOUNT_MEMBERSHIP_AUDIT_ACTIONS, ...ACCOUNT_ORGANIZATION_DELETE_AUDIT_ACTIONS]);
const IDENTITY_ACTIONS = new Set<string>(PUBLISHING_IDENTITY_AUDIT_ACTIONS);
const SESSION_ACTIONS = new Set<string>(ACCOUNT_SESSION_AUDIT_ACTIONS);
// J/4.6 value formats (the migration 0044 CHECK bounds). The service's own
// normalizers remain the validators; these only refuse a malformed record.
const HANDLE_VALUE = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const HOSTNAME_VALUE = /^[a-z0-9.-]+$/;
const handleValue = (value: unknown): value is string => typeof value === "string" && HANDLE_VALUE.test(value);
const hostnameValue = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 4 && value.length <= 253 && HOSTNAME_VALUE.test(value);
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
const validId = (value: unknown): value is string => typeof value === "string" && value.length === 22 && PUBLIC_ID.test(value);
// K/1b subject and retention formats (the migration 0047 CHECK bounds). The
// domain services compute these bounded forms; these only refuse a
// malformed record.
const HASHED = /^h:[0-9a-f]{64}$/;
const subjectValue = (value: unknown): value is string => typeof value === "string" && [...value].length >= 1 && [...value].length <= 66
  && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
const artifactValue = (value: unknown): value is string => typeof value === "string" && /^([0-9a-f]{64}|h:[0-9a-f]{64})$/.test(value);
const retentionFromValue = (value: unknown): value is string => typeof value === "string"
  && (HASHED.test(value) || (/^[1-9][0-9]{0,14}$/.test(value) && Number(value) >= 7));

function invalid(): never { throw new Error("Invalid security audit input"); }
function keys(value: object, expected: readonly string[]): void {
  if (Object.keys(value).length !== expected.length || expected.some((key) => !Object.hasOwn(value, key))) invalid();
}

/** Unwired account/platform audit foundation. Emit SUCCESS only after the
 *  authoritative business transaction promise resolves. Invoke with `void`;
 *  delivery is best effort and never a revocation/issuance authority. Never
 *  pass a transaction-bound repository or emit success inside a transaction.
 *  D/J/K own production wiring, per-action permissions and lifecycle events.
 *  No org log or API reader is accessed by this service. */
export class SecurityAuditService {
  constructor(
    private readonly repo: SecurityAuditRepositoryPort,
    private readonly retention: SecurityAuditRetentionPort,
    private readonly clock: SecurityAuditClockPort,
    private readonly tasks: SecurityAuditTasksPort = backgroundTasks,
    private readonly shouldPrune: () => boolean = () => Math.random() < 0.01,
  ) {}

  bindAccount(actor: SecurityAuditActor): AccountSecurityAuditEmit {
    const bound = this.actor(actor);
    return (event) => this.log(bound, "account", null, event);
  }

  /** J/5 recovery actor (docs/design/api-token-password-reset-recovery.md
   *  §6): the user a committed password-reset proof named. It is not a
   *  session and not a token, so it is recorded as `password_reset` with no
   *  token ID, and it can only produce the successful account-audience
   *  `api_token.revoke_all` event. Binding is not authorization: the caller
   *  emits only after the recovery transaction committed. */
  bindPasswordResetRecovery(userId: string): AccountSecurityAuditEmit {
    if (typeof userId !== "string" || userId.length < 1 || userId.length > 128 || /[\u0000-\u001f\u007f-\u009f]/u.test(userId)) invalid();
    const bound = Object.freeze({ actorUserId: userId, authMethod: "password_reset" as const, apiTokenId: null });
    return (event) => this.log(bound, "account", null, event);
  }

  /** Authority must come from the corresponding live authorization gate,
   *  never membership.role or token scope possession. Distinct authorities
   *  cannot log each other's permission family. This grants no read access. */
  bindPlatform(actor: SecurityAuditActor, authority: PlatformAuditAuthority): PlatformSecurityAuditEmit {
    if (authority !== "app_admin" && authority !== "better_auth_admin") invalid();
    const bound = this.actor(actor);
    return (event) => this.log(bound, "platform", authority, event);
  }

  /** Reuse the existing audit retention policy at future boot wiring and
   *  sampled inserts. Failures are bounded and contain no adapter diagnostics. */
  async pruneExpired(): Promise<number> {
    try {
      const days = await this.retention.getRetentionDays();
      const now = this.clock.now();
      if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS || !validDate(now)) invalid();
      return await this.repo.deleteOlderThan(new Date(now.getTime() - days * 86_400_000));
    } catch { throw new Error("Security audit retention unavailable"); }
  }

  private actor(input: SecurityAuditActor): Pick<SecurityAuditRecord, "actorUserId" | "authMethod" | "apiTokenId"> {
    if (!input || typeof input.userId !== "string" || input.userId.length < 1 || input.userId.length > 128
      || /[\u0000-\u001f\u007f-\u009f]/u.test(input.userId) || !input.principal) invalid();
    if (input.principal.kind === "session") {
      return Object.freeze({ actorUserId: input.userId, authMethod: "session", apiTokenId: null });
    }
    if (input.principal.kind !== "apiToken" || !validId(input.principal.tokenId)) invalid();
    return Object.freeze({ actorUserId: input.userId, authMethod: "api_token", apiTokenId: input.principal.tokenId });
  }

  private log(
    actor: Pick<SecurityAuditRecord, "actorUserId" | "authMethod" | "apiTokenId">,
    audience: "account" | "platform", authority: PlatformAuditAuthority | null, input: unknown,
  ): Promise<void> {
    let row: SecurityAuditRecord;
    try {
      if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
      const event = input as Record<string, unknown>;
      const now = this.clock.now();
      if (!validDate(now) || !["success", "denied", "failed"].includes(event.outcome as string)) invalid();
      const failure = event.outcome !== "success";
      if (failure && !SECURITY_AUDIT_FAILURES.includes(event.reason as never)) invalid();
      // J/5: a reset proof records only its committed revoke-all.
      if (actor.authMethod === "password_reset" && (audience !== "account" || failure || event.action !== "api_token.revoke_all")) invalid();
      const payload = { targetTokenId: null, scopeNames: null, expiresAt: null, affectedCount: null, permission: null } as Pick<
        SecurityAuditRecord, "targetTokenId" | "scopeNames" | "expiresAt" | "affectedCount" | "permission"
      >;
      // J/4 correlation fields exist only on action-proof rows; every other
      // event keeps its exact pre-J/4 record shape.
      let proof: Pick<SecurityAuditRecord, "operationId" | "actionRequestId"> = {};
      // J/4.6 value columns exist only on identity rows; every other event
      // keeps its exact pre-J/4.6 record shape.
      let values: Pick<SecurityAuditRecord, "previousValue" | "newValue"> = {};
      // K/1b platform-operation columns exist only on token platform rows;
      // every other event keeps its exact pre-K/1b record shape.
      let platform: Pick<SecurityAuditRecord, "actionProof" | "operationId" | "subjectId" | "subjectVersion" | "artifactSha256"
        | "retentionFrom" | "retentionTo"> = {};
      if (audience === "account" && ACTION_PROOF_ACTIONS.has(event.action as string)) {
        keys(event, failure ? ["action", "outcome", "tokenId", "operationId", "actionRequestId", "reason"]
          : ["action", "outcome", "tokenId", "operationId", "actionRequestId"]);
        if (!validId(event.tokenId) || !validId(event.actionRequestId) || typeof event.operationId !== "string"
          || !Object.hasOwn(API_TOKEN_ACTION_OPERATIONS, event.operationId)) invalid();
        // request/cancel/redeem: the presenting PAT; approve/deny: a session.
        if (ACTION_PROOF_TOKEN_ACTORS.has(event.action as string)
          ? actor.authMethod !== "api_token" || actor.apiTokenId !== event.tokenId : actor.authMethod !== "session") invalid();
        Object.assign(payload, { targetTokenId: event.tokenId });
        proof = { operationId: event.operationId as SecurityAuditRecord["operationId"], actionRequestId: event.actionRequestId };
      } else if (audience === "account" && IDENTITY_ACTIONS.has(event.action as string)) {
        // J/4.6: success-only, exactly the closed action and its two values;
        // every other payload column stays null.
        if (failure) invalid();
        keys(event, ["action", "outcome", "previous", "next"]);
        const valid = event.action === "publish.handle.update"
          ? handleValue(event.next) && (event.previous === null || handleValue(event.previous))
          : (event.next === null || hostnameValue(event.next)) && (event.previous === null || hostnameValue(event.previous));
        if (!valid) invalid();
        values = { previousValue: event.previous as string | null, newValue: event.next as string | null };
      } else if (audience === "account" && SESSION_ACTIONS.has(event.action as string)) {
        // J/2: an API-token actor only; exactly the action, the outcome and,
        // for a failure, the bounded reason. Every payload column stays null.
        if (actor.authMethod !== "api_token") invalid();
        keys(event, failure ? ["action", "outcome", "reason"] : ["action", "outcome"]);
      } else if (audience === "account" && PUBLISHING_ACTIONS.has(event.action as string)) {
        // H/2/H/3/F/3: success-only, exactly the closed action; every
        // payload column stays null (no handle, template, domain or org data).
        if (failure) invalid();
        keys(event, ["action", "outcome"]);
      } else if (audience === "account") {
        if (!TOKEN_ACTIONS.has(event.action as string)) invalid();
        if (failure) keys(event, ["action", "outcome", "reason"]);
        else if (event.action === "api_token.revoke_all") {
          keys(event, ["action", "outcome", "affectedCount"]);
          if (!Number.isSafeInteger(event.affectedCount) || (event.affectedCount as number) < 0 || (event.affectedCount as number) > 2_147_483_647) invalid();
          Object.assign(payload, { affectedCount: event.affectedCount });
        } else {
          if (!validId(event.tokenId)) invalid();
          Object.assign(payload, { targetTokenId: event.tokenId });
          if (event.action === "api_token.create") {
            keys(event, ["action", "outcome", "tokenId", "scopes", "expiresAt"]);
            if (!validDate(event.expiresAt) || !Array.isArray(event.scopes) || event.scopes.length > API_TOKEN_SCOPES.length) invalid();
            const scopes = [...event.scopes];
            if (scopes.some((scope) => typeof scope !== "string" || !SCOPES.has(scope)) || new Set(scopes).size !== scopes.length) invalid();
            Object.assign(payload, { scopeNames: Object.freeze(scopes.sort()), expiresAt: new Date(event.expiresAt.getTime()) });
          } else keys(event, ["action", "outcome", "tokenId"]);
        }
      } else if (Object.hasOwn(event, "actionProof")) {
        // K/1b: a committed token platform mutation. Success only, the
        // app_admin authority, a token actor, the marker, the K/1 operation
        // with its own permission, and exactly its typed subject.
        if (failure || authority !== "app_admin" || actor.authMethod !== "api_token" || event.actionProof !== true
          || event.action !== "platform.operation" || !isApiTokenPlatformActionOperation(event.operationId)) invalid();
        if (event.operationId === "audit.updateRetention") {
          keys(event, ["action", "outcome", "permission", "actionProof", "operationId", "retention"]);
          const retention = event.retention as Record<string, unknown> | null;
          if (event.permission !== "platform:audit:manage" || !retention || typeof retention !== "object") invalid();
          keys(retention, ["from", "to"]);
          if (!retentionFromValue(retention.from) || !Number.isSafeInteger(retention.to) || (retention.to as number) < MIN_RETENTION_DAYS
            || (retention.to as number) > MAX_RETENTION_DAYS) invalid();
          platform = { actionProof: true, operationId: event.operationId, retentionFrom: retention.from, retentionTo: retention.to as number };
        } else {
          keys(event, ["action", "outcome", "permission", "actionProof", "operationId", "subject"]);
          const subject = event.subject as Record<string, unknown> | null;
          if (event.permission !== "platform:releases:manage" || !subject || typeof subject !== "object") invalid();
          keys(subject, ["id", "version", "artifactSha256"]);
          if (!subjectValue(subject.id) || !subjectValue(subject.version) || !artifactValue(subject.artifactSha256)) invalid();
          platform = { actionProof: true, operationId: event.operationId, subjectId: subject.id, subjectVersion: subject.version,
            artifactSha256: subject.artifactSha256 };
        }
        Object.assign(payload, { permission: event.permission });
      } else {
        keys(event, failure ? ["action", "outcome", "permission", "reason"] : ["action", "outcome", "permission"]);
        if (event.action !== "platform.operation" || !PLATFORM_AUDIT_PERMISSIONS.includes(event.permission as never)
          || !(event.permission as string).startsWith(authority === "app_admin" ? "platform:" : "auth-admin:")) invalid();
        Object.assign(payload, { permission: event.permission });
      }
      row = Object.freeze({ id: crypto.randomUUID(), audience, accountUserId: audience === "account" ? actor.actorUserId : null,
        platformAuthority: authority, actorUserId: actor.actorUserId, authMethod: actor.authMethod, apiTokenId: actor.apiTokenId,
        action: event.action as SecurityAuditRecord["action"], outcome: event.outcome as SecurityAuditRecord["outcome"],
        ...payload, reason: failure ? event.reason as SecurityAuditRecord["reason"] : null, createdAt: new Date(now.getTime()), ...proof, ...values, ...platform });
    } catch {
      // No input or exception object is logged, even on a rejected payload.
      return Promise.resolve();
    }
    // Clone dates/arrays for each attempt so neither caller mutation nor a
    // failed adapter can alter the next retry's fixed event values.
    try {
      return this.tasks.run("security_audit.log", async () => {
        try {
          await this.repo.insert({ ...row, scopeNames: row.scopeNames ? [...row.scopeNames] : null,
            expiresAt: row.expiresAt ? new Date(row.expiresAt.getTime()) : null, createdAt: new Date(row.createdAt.getTime()) });
        } catch { throw new Error("Security audit write unavailable"); }
        if (this.shouldPrune()) await this.pruneExpired();
      }, { retries: 2 }).catch(() => { /* Injected runner failure cannot affect an operation. */ });
    } catch { return Promise.resolve(); }
  }
}
