/**
 * J/5 explicit password-reset recovery endpoint
 * (docs/design/api-token-password-reset-recovery.md).
 *
 * `POST /api/auth/reset-password-recovery` with exactly
 * `{ token, newPassword, revokeAllApiTokens }`. It is a Better Auth endpoint
 * so it keeps upstream's router behavior: the origin check for cookie-bearing
 * requests, JSON-only bodies, the `{code, message}` error envelope, Better
 * Auth's rate limiter and the same password hasher and length bounds that
 * `/reset-password` uses. The use case, its single owner-first transaction
 * and the account audit event live in `PasswordResetRecoveryService`.
 *
 * Better Auth's own `/reset-password` is unchanged. It cannot carry the
 * choice: it commits each step separately, and its body schema would strip
 * an extra field silently.
 */
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { PASSWORD_RESET_RECOVERY_PATH, type PasswordResetRecoveryResponse } from "@filestor/shared/password-reset-recovery";
import { PasswordResetRecoveryError, type PasswordResetRecoveryService } from "../../services/password-reset-recovery.service";

export { PASSWORD_RESET_RECOVERY_PATH };
const BODY_KEYS = ["newPassword", "revokeAllApiTokens", "token"] as const;

/** The upstream options this endpoint mirrors. A change to any of them must
 *  revisit the design instead of letting the two endpoints diverge. */
function assertReviewedConfiguration(options: {
  emailAndPassword?: { enabled?: boolean; onPasswordReset?: unknown; revokeSessionsOnPasswordReset?: unknown };
  secondaryStorage?: unknown;
  verification?: { storeIdentifier?: unknown; storeInDatabase?: unknown };
  databaseHooks?: { account?: unknown; verification?: unknown };
}): void {
  const emailAndPassword = options.emailAndPassword;
  // The recovery writes `account` and `verification` rows directly in its own
  // transaction, so upstream database hooks on those models would be skipped.
  if (emailAndPassword?.enabled !== true || emailAndPassword.onPasswordReset !== undefined
    || emailAndPassword.revokeSessionsOnPasswordReset !== undefined || options.secondaryStorage !== undefined
    || options.verification?.storeIdentifier !== undefined
    || options.databaseHooks?.account !== undefined || options.databaseHooks?.verification !== undefined) {
    throw new Error("Password-reset recovery requires the reviewed Better Auth reset configuration");
  }
}

function invalidInput(): never {
  throw APIError.from("BAD_REQUEST", { code: "PASSWORD_RESET_INVALID_INPUT", message: "Invalid password reset request" });
}

export function passwordResetRecovery(service: PasswordResetRecoveryService): BetterAuthPlugin {
  return {
    id: "filestor-password-reset-recovery",
    init(ctx) {
      assertReviewedConfiguration(ctx.options);
    },
    endpoints: {
      filestorPasswordResetRecovery: createAuthEndpoint(PASSWORD_RESET_RECOVERY_PATH, { method: "POST", requireHeaders: true }, async (ctx) => {
        // No query is read: the reset capability travels only in the body.
        const body: unknown = ctx.body;
        if (!body || typeof body !== "object" || Array.isArray(body)) invalidInput();
        const keys = Object.keys(body).sort();
        if (keys.length !== BODY_KEYS.length || keys.some((key, index) => key !== BODY_KEYS[index])) invalidInput();
        const { token, newPassword, revokeAllApiTokens } = body as Record<string, unknown>;
        if (typeof token !== "string" || typeof newPassword !== "string" || typeof revokeAllApiTokens !== "boolean") invalidInput();
        const password = ctx.context.password;
        try {
          const result = await service.reset({ token, newPassword, revokeAllApiTokens }, {
            minLength: password.config.minPasswordLength,
            maxLength: password.config.maxPasswordLength,
            hash: value => password.hash(value),
            newAccountId: () => {
              const id = ctx.context.generateId({ model: "account" });
              if (typeof id !== "string") throw new Error("Account id unavailable");
              return id;
            },
          });
          const response: PasswordResetRecoveryResponse = { status: true, apiTokensRevoked: result.apiTokensRevoked };
          return ctx.json(response);
        } catch (error) {
          const code = error instanceof PasswordResetRecoveryError ? error.code : "PASSWORD_RESET_UNAVAILABLE";
          const message = error instanceof PasswordResetRecoveryError ? error.message : "Password reset could not be completed";
          throw APIError.from(code === "PASSWORD_RESET_UNAVAILABLE" ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST", { code, message });
        }
      }),
    },
  };
}
