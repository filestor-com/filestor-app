"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { ApiError } from "@/lib/api-error";
import { usePasswordResetRecovery } from "@/lib/hooks";
import { checkPasswordBreached, pwnedPasswordMessage } from "@/lib/pwned-password";

/** Copy for the J/5 recovery refusals the user can act on. */
function resetErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === "INVALID_TOKEN") {
    return "This reset link is invalid, expired or already used. If you just reset your password, try signing in with the new one.";
  }
  if (error instanceof ApiError && error.code === "PASSWORD_RESET_UNAVAILABLE") {
    // Almost always nothing committed; a lost commit acknowledgement is the
    // one case where it did, and then the link reports it was used.
    return "Your password may not have been changed. Try the link again; if it says the link was used, sign in with your new password.";
  }
  return error instanceof Error && error.message ? error.message : "Failed to reset password";
}

export function useResetPassword(token: string | null) {
  const recover = usePasswordResetRecovery();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [requestSubmitted, setRequestSubmitted] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const completed = useRef(false);
  const currentToken = useRef(token);
  useLayoutEffect(() => { currentToken.current = token; }, [token]);

  useEffect(() => {
    generation.current++;
    pending.current = false;
    completed.current = false;
    setMessage("");
    setError("");
    setSubmitting(false);
    setRequestSubmitted(false);
    return () => { generation.current++; };
  }, [token]);

  async function requestReset(email: string): Promise<void> {
    if (token || pending.current || completed.current) return;
    const started = generation.current;
    pending.current = true;
    setError("");
    setSubmitting(true);
    try {
      await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
    } catch {
      // Account existence must not change the confirmation, including on
      // transport failure or a returned Better Auth error.
    } finally {
      if (started === generation.current && currentToken.current === token) {
        pending.current = false;
        completed.current = true;
        setSubmitting(false);
        setRequestSubmitted(true);
      }
    }
  }

  async function resetPassword(password: string, revokeAllApiTokens: boolean): Promise<void> {
    if (!token || pending.current || completed.current) return;
    const started = generation.current;
    const current = () => started === generation.current && currentToken.current === token;
    pending.current = true;
    setError("");
    setSubmitting(true);
    try {
      const pwned = await checkPasswordBreached(password);
      if (!current()) return;
      if (pwned.breached) {
        setError(pwnedPasswordMessage(pwned.count));
        return;
      }
      const result = await recover.mutateAsync({ token, newPassword: password, revokeAllApiTokens });
      if (!current()) return;
      completed.current = true;
      setMessage(result.apiTokensRevoked
        ? "Password reset successfully. All of your API tokens were revoked."
        : "Password reset successfully.");
    } catch (error) {
      if (current()) setError(resetErrorMessage(error));
    } finally {
      if (current()) {
        pending.current = false;
        setSubmitting(false);
      }
    }
  }

  return { message, error, submitting, requestSubmitted, requestReset, resetPassword };
}
