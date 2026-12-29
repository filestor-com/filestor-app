"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { checkPasswordBreached, pwnedPasswordMessage } from "@/lib/pwned-password";

export type PasswordChangeInput = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
  revokeOtherSessions: boolean;
};

export function useAccountSecurity(userId: string | null, sessionId: string | null) {
  const owner = JSON.stringify([userId, sessionId]);
  const currentOwner = useRef({ userId, owner });
  useLayoutEffect(() => { currentOwner.current = { userId, owner }; }, [userId, owner]);
  const generation = useRef(0);
  const pending = useRef(false);
  const [credentials, setCredentials] = useState<{ owner: string; value: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    const started = ++generation.current;
    pending.current = false;
    setSubmitting(false);
    setError("");
    setSuccess(false);
    setCredentials(null);
    if (userId) {
      void authClient.listAccounts().then((result) => {
        if (started !== generation.current || currentOwner.current.userId !== userId) return;
        const accounts = (result?.data ?? []) as Array<{ providerId?: string }>;
        setCredentials({ owner: userId, value: accounts.some((account) => account.providerId === "credential") });
      }).catch(() => {
        if (started === generation.current && currentOwner.current.userId === userId) setCredentials({ owner: userId, value: false });
      });
    }
    return () => { generation.current++; };
  }, [userId]);

  async function changePassword(input: PasswordChangeInput): Promise<boolean> {
    if (!userId || pending.current) return false;
    const started = generation.current;
    const current = () => started === generation.current && currentOwner.current.userId === userId;
    setError("");
    setSuccess(false);
    if (input.newPassword !== input.confirmPassword) {
      setError("New passwords don't match.");
      return false;
    }
    if (input.newPassword === input.currentPassword) {
      setError("The new password must differ from your current password.");
      return false;
    }
    pending.current = true;
    setSubmitting(true);
    try {
      const pwned = await checkPasswordBreached(input.newPassword);
      if (!current() || currentOwner.current.owner !== owner) return false;
      if (pwned.breached) {
        setError(pwnedPasswordMessage(pwned.count));
        return false;
      }
      const result = await authClient.changePassword({
        currentPassword: input.currentPassword,
        newPassword: input.newPassword,
        revokeOtherSessions: input.revokeOtherSessions,
      });
      if (!current()) return false;
      if (result.error) throw result.error;
      setSuccess(true);
      return true;
    } catch (err) {
      if (current()) {
        const message = (err as { message?: string })?.message ?? "Couldn't change password";
        setError(/invalid password/i.test(message) ? "Current password is incorrect." : message);
      }
      return false;
    } finally {
      if (current()) {
        pending.current = false;
        setSubmitting(false);
      }
    }
  }

  return { hasCredentialAccount: credentials?.owner === userId ? credentials.value : null,
    submitting, error, success, changePassword };
}
