"use client";

import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Dialog } from "@/components/ui/dialog";
import { useMfa, type MfaMode as Mode } from "./use-mfa";
import { copyToClipboard } from "@/lib/clipboard";
import { triggerBlobDownload } from "@/lib/download";

interface MfaDialogProps {
  open: boolean;
  mode: Mode;
  onClose: () => void;
  onCompleted: () => void;
  /** True if the signed-in user has a Better Auth `credential` account row.
   *  When false, the user signed up via Google (or another OAuth-only path)
   *  and the backend's `allowPasswordless: true` lets them enable/disable/
   *  regenerate 2FA without a password. `null` means detection is still in
   *  flight (parent hasn't returned a listAccounts result yet). */
  hasCredentialAccount: boolean | null;
}

/**
 * Drives the three account-page MFA flows from a single dialog:
 *
 *   enable     → (password for credential users) → server returns totpURI +
 *                backupCodes → user scans the QR / pastes the secret →
 *                types a TOTP code → verifyTotp → enabled
 *   disable    → (password for credential users) → server clears TOTP
 *   regenerate → (password for credential users) → fresh backup codes
 *
 * For OAuth-only users (`hasCredentialAccount === false`) the password step
 * is skipped; all three actions keep an explicit confirmation step without
 * a password input.
 *
 * Backup codes are shown exactly once and offered as a downloadable .txt
 * — the user is responsible for storing them somewhere safe.
 */
export function MfaDialog({ open, mode, onClose, onCompleted, hasCredentialAccount }: MfaDialogProps) {
  const [password, setPassword] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const { busy, error, totpUri, secret, backupCodes, successMessage, submit, verify, cancel } =
    useMfa({ open, mode, hasCredentialAccount });

  useEffect(() => {
    setPassword("");
    setVerificationCode("");
  }, [open, mode]);

  function handleSubmit(e: React.FormEvent): void {
    e.preventDefault();
    void submit(password);
  }

  function handleConfirm(): void {
    void submit(null);
  }

  function handleVerify(e: React.FormEvent): void {
    e.preventDefault();
    void verify(verificationCode);
  }

  function close(): void {
    if (successMessage) onCompleted();
    cancel();
    onClose();
  }

  const title =
    mode === "enable"
      ? "Enable two-factor authentication"
      : mode === "disable"
        ? "Disable two-factor authentication"
        : "Regenerate backup codes";

  return (
    <Dialog open={open} onClose={close} title={title}>
      <div className="grid gap-4 text-sm">
        {successMessage ? (
          <SuccessPanel
            message={successMessage}
            backupCodes={mode !== "disable" ? backupCodes : null}
            onDone={close}
          />
        ) : totpUri && backupCodes && !successMessage ? (
          <VerifyPanel
            totpUri={totpUri}
            secret={secret}
            backupCodes={backupCodes}
            code={verificationCode}
            setCode={setVerificationCode}
            busy={busy}
            error={error}
            onVerify={handleVerify}
            onCancel={close}
          />
        ) : mode === "regenerate" && backupCodes && !successMessage ? (
          <SuccessPanel
            message="Here are your new backup codes. Your previous codes are now invalid."
            backupCodes={backupCodes}
            onDone={() => { onCompleted(); close(); }}
          />
        ) : hasCredentialAccount === null ? (
          <p className="text-text-secondary">Loading…</p>
        ) : hasCredentialAccount === false ? (
          <ConfirmPanel
            mode={mode}
            busy={busy}
            error={error}
            onConfirm={handleConfirm}
            onCancel={close}
          />
        ) : (
          <PasswordPanel
            mode={mode}
            password={password}
            setPassword={setPassword}
            busy={busy}
            error={error}
            onSubmit={handleSubmit}
            onCancel={close}
          />
        )}
      </div>
    </Dialog>
  );
}

// ---------- subviews -----------------------------------------------------

function PasswordPanel({
  mode, password, setPassword, busy, error, onSubmit, onCancel,
}: {
  mode: Mode;
  password: string;
  setPassword: (v: string) => void;
  busy: boolean;
  error: string;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <p className="text-text-secondary">
        {mode === "enable"
          ? "Confirm your password to set up two-factor authentication."
          : mode === "disable"
            ? "Confirm your password to disable two-factor authentication."
            : "Confirm your password to regenerate your backup codes. The previous set will be invalidated."}
      </p>
      <label className="block text-text-secondary">
        <span className="mb-1 block">Password</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
          className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm outline-none focus:border-accent"
        />
      </label>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-[var(--radius-button)] bg-accent px-4 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Working…" : mode === "disable" ? "Disable" : "Continue"}
        </button>
      </div>
    </form>
  );
}

function ConfirmPanel({
  mode, busy, error, onConfirm, onCancel,
}: {
  mode: Mode;
  busy: boolean;
  error: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const prompt =
    mode === "enable"
      ? "Generate a TOTP secret and backup codes? You'll scan a QR code with your authenticator app next."
      : mode === "disable"
        ? "Disable two-factor authentication on this account?"
        : "Generate a new set of backup codes? Your previous codes will be invalidated.";
  const confirmLabel =
    mode === "enable" ? "Set up" : mode === "disable" ? "Disable" : "Regenerate";
  return (
    <div className="grid gap-4">
      <p className="text-text-secondary">{prompt}</p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="rounded-[var(--radius-button)] bg-accent px-4 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </div>
  );
}

function VerifyPanel({
  totpUri, secret, backupCodes, code, setCode, busy, error, onVerify, onCancel,
}: {
  totpUri: string;
  secret: string | null;
  backupCodes: string[];
  code: string;
  setCode: (v: string) => void;
  busy: boolean;
  error: string;
  onVerify: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  return (
    <form onSubmit={onVerify} className="grid gap-4">
      <p className="text-text-secondary">
        Scan this QR with an authenticator app (Google Authenticator, 1Password, Authy)
        or paste the secret manually. Then enter the 6-digit code from the app to verify.
      </p>
      <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
        <div className="rounded-[var(--radius-input)] bg-white p-3" aria-hidden="true">
          <QRCodeSVG value={totpUri} size={160} />
        </div>
        <div className="grid gap-2 text-xs">
          <div className="text-text-secondary">Manual entry secret:</div>
          <code className="break-all rounded bg-bg-hover px-2 py-1 font-mono text-text-primary">{secret}</code>
        </div>
      </div>

      <BackupCodesPanel codes={backupCodes} note="Save these backup codes somewhere safe — each works exactly once if you lose access to your authenticator." />

      <label className="block text-text-secondary">
        <span className="mb-1 block">Verification code from your app</span>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
          maxLength={8}
          autoFocus
          required
          className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 font-mono text-lg tracking-widest outline-none focus:border-accent"
        />
      </label>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy || code.length < 6}
          className="rounded-[var(--radius-button)] bg-accent px-4 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Verifying…" : "Verify & enable"}
        </button>
      </div>
    </form>
  );
}

function SuccessPanel({
  message, backupCodes, onDone,
}: {
  message: string;
  backupCodes: string[] | null;
  onDone: () => void;
}) {
  return (
    <div className="grid gap-4">
      <p className="text-text-secondary">{message}</p>
      {backupCodes && backupCodes.length > 0 && (
        <BackupCodesPanel codes={backupCodes} note="Store these somewhere safe — each can be used exactly once." />
      )}
      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={onDone}
          className="rounded-[var(--radius-button)] bg-accent px-4 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover"
        >
          Done
        </button>
      </div>
    </div>
  );
}

function BackupCodesPanel({ codes, note }: { codes: string[]; note: string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  // Backup codes are the canonical show-once secret, displayed inside a modal
  // <dialog> — exactly what lib/clipboard's helper exists for. A bare
  // `void navigator.clipboard?.writeText(...)` is undefined in an insecure
  // context and swallows rejections, so the user closes the dialog believing
  // codes they never received are on their clipboard.
  async function copy(): Promise<void> {
    setCopyState(await copyToClipboard(codes.join("\n")) ? "copied" : "failed");
  }
  function download(): void {
    const blob = new Blob([codes.join("\n") + "\n"], { type: "text/plain" });
    triggerBlobDownload(blob, "filestor-backup-codes.txt");
  }
  return (
    <div className="rounded-[var(--radius-input)] border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <div className="font-medium">Backup codes</div>
      <p className="mt-1">{note}</p>
      <pre className="mt-2 grid grid-cols-2 gap-1 rounded bg-white p-2 font-mono text-[11px] text-amber-900">
        {codes.map((c) => <span key={c}>{c}</span>)}
      </pre>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => { void copy(); }} className="rounded border border-amber-300 bg-white px-2 py-1 text-amber-900 hover:bg-amber-100">
          {copyState === "copied" ? "Copied" : "Copy"}
        </button>
        <button type="button" onClick={download} className="rounded border border-amber-300 bg-white px-2 py-1 text-amber-900 hover:bg-amber-100">Download .txt</button>
      </div>
      {copyState === "failed" && (
        <p className="mt-2 font-medium">
          Couldn&apos;t copy to the clipboard. Use Download .txt, or select the codes above and copy them manually.
        </p>
      )}
    </div>
  );
}
