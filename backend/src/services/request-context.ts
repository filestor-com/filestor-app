// Transport-neutral request context handed to services by controllers.
// Current controllers resolve it from the Better Auth session. B/3 adds
// neutral principal types; C/1 will wire explicit credential selection.
// Services rely on this shape and nothing HTTP-shaped.
import type { ApiTokenScope } from "./api-token-ports";
import type { BoundAuditEvent } from "./audit.service";

/** Safe credential identity only; never a fabricated Better Auth session. */
export interface SessionPrincipal {
  readonly kind: "session";
  readonly sessionId: string;
  /** True for a Better Auth admin impersonation session
   *  (`session.impersonatedBy` set). Such a session carries the target's
   *  real user row; it must never exercise platform app_admin authority
   *  (`isAppAdmin`). Only the boolean is carried — not the admin's id. */
  readonly impersonated: boolean;
}

export interface ApiTokenPrincipal {
  readonly kind: "apiToken";
  readonly tokenId: string;
  readonly memberId: string;
  readonly scopes: readonly ApiTokenScope[];
  readonly expiresAt: Date;
}

export type RequestPrincipal = SessionPrincipal | ApiTokenPrincipal;

/** Bound audit emitter — org/actor/ip/ua are already attached by the
 *  caller; the service supplies the event payload. Fire-and-forget:
 *  always `void ctx.audit(...)`, never await it in a handler path. */
export type AuditEmit = (event: BoundAuditEvent) => Promise<void>;

export interface RequestContext {
  /** Absent for legacy session callers until C/1 integrates both resolvers. */
  principal?: RequestPrincipal;
  organizationId: string;
  /** Better Auth user record. `name`/`email` are optional because dev
   *  bypass and older callers may not populate them — services derive
   *  display-name fallbacks (`user.name ?? user.email ?? ""`).
   *  `emailVerified`/`appRole` feed `isAppAdmin` checks (together with
   *  `principal`, which must be a non-impersonated session). */
  user: {
    id: string;
    name?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    appRole?: string | null;
    /** Better Auth administrator role, distinct from member.role/appRole. */
    role?: string | null;
  };
  member: { role: string };
  audit: AuditEmit;
}
