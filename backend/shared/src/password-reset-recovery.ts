/** J/5 password-reset recovery wire contract
 *  (docs/design/api-token-password-reset-recovery.md §1, §5), shared by the
 *  backend Better Auth endpoint and the frontend wire call. */

/** Better Auth plugin endpoint path, relative to the `/api/auth` base. */
export const PASSWORD_RESET_RECOVERY_PATH = "/reset-password-recovery";

/** The request body: exactly these three members. The boolean is required. */
export interface PasswordResetRecoveryRequest {
  readonly token: string;
  readonly newPassword: string;
  readonly revokeAllApiTokens: boolean;
}

/** `200` body, sent only after the recovery transaction committed.
 *  `apiTokensRevoked` is true exactly when the choice was selected. */
export interface PasswordResetRecoveryResponse {
  readonly status: true;
  readonly apiTokensRevoked: boolean;
}

/** Error codes in Better Auth's `{ code, message }` envelope. */
export type PasswordResetRecoveryErrorCode =
  | "PASSWORD_RESET_INVALID_INPUT" | "INVALID_TOKEN" | "PASSWORD_TOO_SHORT" | "PASSWORD_TOO_LONG" | "PASSWORD_RESET_UNAVAILABLE";
