"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";

export type MfaMode = "enable" | "disable" | "regenerate";
type TwoFactorBody = { password: string };
type State = {
  busy: boolean;
  error: string;
  totpUri: string | null;
  secret: string | null;
  backupCodes: string[] | null;
  successMessage: string | null;
};
const initialState = (): State => ({
  busy: false, error: "", totpUri: null, secret: null, backupCodes: null, successMessage: null,
});

export function useMfa({ open, mode, hasCredentialAccount }: {
  open: boolean;
  mode: MfaMode;
  hasCredentialAccount: boolean | null;
}) {
  const [state, setState] = useState<State>(initialState);
  const generation = useRef(0);
  const pending = useRef(false);
  const cancel = useCallback(() => {
    generation.current++;
    pending.current = false;
    setState(initialState());
  }, []);

  useEffect(() => {
    cancel();
    return () => { generation.current++; pending.current = false; };
  }, [open, mode, hasCredentialAccount, cancel]);

  async function run(work: () => Promise<Partial<State>>, fallback: string): Promise<void> {
    if (!open || hasCredentialAccount === null || pending.current) return;
    const started = generation.current;
    pending.current = true;
    setState((current) => ({ ...current, busy: true, error: "" }));
    try {
      const result = await work();
      if (started === generation.current) setState((current) => ({ ...current, ...result }));
    } catch (error) {
      if (started === generation.current) {
        setState((current) => ({ ...current, error: extractMessage(error) ?? safeStringify(error) ?? fallback }));
      }
    } finally {
      if (started === generation.current) {
        pending.current = false;
        setState((current) => ({ ...current, busy: false }));
      }
    }
  }

  function submit(password: string | null): Promise<void> {
    return run(async () => {
      // The backend permits omitted passwords for OAuth-only accounts;
      // the client's endpoint type still requires a password field.
      const body = (hasCredentialAccount ? { password: password ?? "" } : {}) as TwoFactorBody;
      if (mode === "enable") {
        const result = await authClient.twoFactor.enable(body);
        if (result.error) throw result.error;
        const data = (result.data ?? {}) as { totpURI?: string; backupCodes?: string[] | string };
        if (!data.totpURI) throw new Error("Server didn't return a TOTP URI");
        return { totpUri: data.totpURI, secret: extractSecretFromTotpUri(data.totpURI),
          backupCodes: parseBackupCodes(data.backupCodes) };
      }
      if (mode === "disable") {
        const result = await authClient.twoFactor.disable(body);
        if (result.error) throw result.error;
        return { successMessage: "Two-factor authentication is disabled." };
      }
      const result = await authClient.twoFactor.generateBackupCodes(body);
      if (result.error) throw result.error;
      const data = (result.data ?? {}) as { backupCodes?: string[] | string };
      return { backupCodes: parseBackupCodes(data.backupCodes) };
    }, "Request failed");
  }

  function verify(code: string): Promise<void> {
    return run(async () => {
      const result = await authClient.twoFactor.verifyTotp({ code });
      if (result.error) throw result.error;
      return { successMessage: "Two-factor authentication is enabled." };
    }, "Code didn't verify — try again");
  }

  return { ...state, submit, verify, cancel };
}

function extractMessage(err: unknown): string | null {
  if (!err) return null;
  if (typeof err === "object" && err !== null) {
    const anyErr = err as {
      message?: string;
      statusText?: string;
      code?: string;
      error?: { message?: string };
    };
    // `||` (not `??`) so empty strings don't poison the fallback chain —
    // some Better Auth error shapes carry an empty `message` and a meaningful
    // `code`; without this, the dialog would render no error at all.
    return anyErr.message || anyErr.error?.message || anyErr.statusText || anyErr.code || null;
  }
  if (typeof err === "string") return err || null;
  return null;
}

function safeStringify(err: unknown): string | null {
  if (err == null) return null;
  try {
    const str = JSON.stringify(err, Object.getOwnPropertyNames(err as object));
    if (!str || str === "{}" || str === "null") return null;
    // Keep the dialog readable — truncate ridiculous payloads.
    return str.length > 400 ? str.slice(0, 400) + "…" : str;
  } catch {
    return null;
  }
}

function parseBackupCodes(input: string[] | string | undefined): string[] {
  if (Array.isArray(input)) return input;
  // The string branch is defensive: current Better Auth versions return an
  // array, but older releases (and some custom server adapters) joined the
  // codes into a single comma- or whitespace-separated string. Cheap to keep.
  if (typeof input === "string") return input.split(/\s*,\s*|\s+/).filter(Boolean);
  return [];
}

function extractSecretFromTotpUri(uri: string): string | null {
  try {
    const params = new URL(uri.replace(/^otpauth:/, "https:")).searchParams;
    return params.get("secret");
  } catch {
    return null;
  }
}
