/**
 * Keeps Filestor's platform authority (`user.appRole = "app_admin"`, plus
 * the verified-email `FILESTOR_APP_ADMINS` fallback) out of reach of Better
 * Auth's administrator role. Design: docs/design/app-role-integrity.md.
 *
 * Better Auth's admin plugin is a separate authority model: its
 * `/admin/update-user` accepts an arbitrary `data` record and writes it
 * through `internalAdapter.updateUser`, and `/admin/create-user` spreads
 * `data` into `createUser`. Neither honours `input: false` on additional
 * fields, so without this plugin a Better Auth admin could stamp
 * `appRole: "app_admin"` on any account (including their own), or clear
 * `twoFactorEnabled` without the twoFactor plugin's password/TOTP proof.
 *
 * Three layers, each independently fail-closed:
 *
 *   1. Protected fields (route `before` hook, unconditional): any
 *      `data` key naming a Filestor-owned privileged user field — every
 *      `additionalFields` entry declared `input: false` in auth.ts — is
 *      refused with 400 `PROTECTED_USER_FIELD` on `/admin/create-user`
 *      and `/admin/update-user`. The list is static, so answering before
 *      Better Auth's own permission check reveals nothing.
 *   2. Platform-admin accounts (route `before` hook, Better Auth
 *      user-managers only): a Better Auth admin may not create an account
 *      on a `FILESTOR_APP_ADMINS` address, re-point an account's email onto
 *      one, change `email`/`emailVerified` of an account that holds or is
 *      listed for app_admin, or set such an account's password. Each would
 *      let Better Auth admin authority become (or take over) app_admin
 *      authority. 403 `APP_ADMIN_ACCOUNT_PROTECTED`. These checks read the
 *      env list and the target row, so they run only for callers Better
 *      Auth would itself authorize — anyone else falls through to Better
 *      Auth's own 401/403 and learns nothing about who is an operator.
 *   3. Storage (database hooks): no Better Auth adapter write may set
 *      `appRole` (create may only carry the default `"user"`). Legitimate
 *      provisioning (`appRoleForIdentity` in the session-create hook,
 *      invitation and paid signup) writes through Drizzle directly and is
 *      unaffected; this catches any other Better Auth path, present or
 *      future, that would pass `appRole` through.
 *
 * Impersonation is handled at the authorization point instead
 * (`isAppAdmin` in security.ts refuses impersonated sessions), because an
 * impersonation session legitimately carries the target's real user row.
 */
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { defaultRoles } from "better-auth/plugins/admin/access";
import { isAppAdminEmail, userHoldsAppAdminRole } from "../../security";

export const PROTECTED_USER_FIELD = "PROTECTED_USER_FIELD";
export const APP_ADMIN_ACCOUNT_PROTECTED = "APP_ADMIN_ACCOUNT_PROTECTED";

const CREATE_USER = "/admin/create-user";
const UPDATE_USER = "/admin/update-user";
const SET_USER_PASSWORD = "/admin/set-user-password";

/** Better Auth admin permission each guarded route itself requires. */
const ROUTE_PERMISSION: Record<string, string> = {
  [CREATE_USER]: "create",
  [UPDATE_USER]: "update",
  [SET_USER_PASSWORD]: "set-password",
};

type UserFieldConfig = Record<string, { input?: boolean }>;

/** Filestor-owned privileged user fields: every additional field declared
 *  `input: false`. Deriving the list from the same config object keeps a
 *  newly added operator-only field protected by default. */
export function protectedUserFields(additionalFields: UserFieldConfig): readonly string[] {
  return Object.freeze(
    Object.entries(additionalFields)
      .filter(([, config]) => config.input === false)
      .map(([name]) => name),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const has = (data: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(data, key);

function protectedFieldError(fields: readonly string[]): APIError {
  return new APIError("BAD_REQUEST", {
    code: PROTECTED_USER_FIELD,
    message: `${fields.join(", ")} cannot be set through Better Auth administration`,
  });
}

function protectedAccountError(): APIError {
  return new APIError("FORBIDDEN", {
    code: APP_ADMIN_ACCOUNT_PROTECTED,
    message: "Platform administrator accounts cannot be managed through Better Auth administration",
  });
}

/** Mirrors Better Auth's admin `hasPermission` for the configuration
 *  auth.ts uses (`admin()` with its default roles, no `adminUserIds`). */
function callerMay(role: string | null | undefined, permission: string): boolean {
  const roles = defaultRoles as Record<string, { authorize: (request: { user: string[] }) => { success: boolean } }>;
  return (role || "user").split(",").some((name) => roles[name.trim()]?.authorize({ user: [permission] }).success === true);
}

/** An account that holds app_admin now, or whose address is listed for it
 *  (an unverified listed account is one `emailVerified: true` away). */
function isProtectedAccount(user: { email?: string | null; emailVerified?: boolean | null; appRole?: string | null }): boolean {
  return userHoldsAppAdminRole(user) || isAppAdminEmail(user.email);
}

/** Route-level guard. Exported so tests can drive it with a fake ctx. */
export async function applyAppRoleIntegrityHook(
  // Better Auth's middleware ctx is wide and not fully exported.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
  fields: readonly string[],
): Promise<void> {
  const path: string | undefined = ctx.path;
  if (!path || !Object.hasOwn(ROUTE_PERMISSION, path)) return;
  const permission = ROUTE_PERMISSION[path]!;
  const body = ctx.body;
  // Malformed bodies fall through to the endpoint's own schema rejection.
  if (!isRecord(body)) return;
  const data = isRecord(body.data) ? body.data : null;

  if (data && (path === CREATE_USER || path === UPDATE_USER)) {
    const blocked = fields.filter((field) => has(data, field));
    if (blocked.length > 0) throw protectedFieldError(blocked);
  }

  // HTTP callers: only a caller Better Auth will authorize for this route
  // gets the account checks; everyone else is refused by Better Auth itself.
  // Header-less server calls (`auth.api.*` without a session) always get
  // them — Better Auth lets those through without a session at all.
  if (ctx.request || ctx.headers) {
    const session = await getSessionFromCtx(ctx, { disableRefresh: true });
    if (!session || !callerMay(session.user.role, permission)) return;
  }

  if (path === CREATE_USER) {
    if (typeof body.email === "string" && isAppAdminEmail(body.email)) throw protectedAccountError();
    return;
  }

  if (path === UPDATE_USER) {
    if (!data || !(has(data, "email") || has(data, "emailVerified"))) return;
    if (has(data, "email") && isAppAdminEmail(String(data.email))) throw protectedAccountError();
  }

  // UPDATE_USER touching identity, or SET_USER_PASSWORD: inspect the target.
  if (body.userId === undefined || body.userId === null) return;
  const target = await ctx.context.internalAdapter.findUserById(String(body.userId));
  if (target && isProtectedAccount(target)) throw protectedAccountError();
}

/** Storage-level guard: no Better Auth adapter write may set `appRole`. */
export function assertNoAppRoleWrite(data: Record<string, unknown> | null | undefined, action: "create" | "update"): void {
  if (!data || !has(data, "appRole") || data.appRole === undefined) return;
  if (action === "create" && data.appRole === "user") return;
  throw protectedFieldError(["appRole"]);
}

export function appRoleIntegrity(options: { protectedFields: readonly string[] }): BetterAuthPlugin {
  const fields = Object.freeze([...options.protectedFields]);
  return {
    id: "filestor-app-role-integrity",
    init() {
      return {
        options: {
          databaseHooks: {
            user: {
              create: {
                before: async (user: Record<string, unknown>) => {
                  assertNoAppRoleWrite(user, "create");
                },
              },
              update: {
                before: async (user: Record<string, unknown>) => {
                  assertNoAppRoleWrite(user, "update");
                },
              },
            },
          },
        },
      };
    },
    hooks: {
      before: [
        {
          matcher(context) {
            return !!context.path && Object.hasOwn(ROUTE_PERMISSION, context.path);
          },
          handler: createAuthMiddleware(async (ctx) => {
            await applyAppRoleIntegrityHook(ctx, fields);
          }),
        },
      ],
    },
  };
}
