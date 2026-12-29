"use client";

import { GoogleMark } from "@/components/google-mark";

/** Wizard step 1 — name/email/password + optional Google OAuth entry.
 *  Pure view: all state and handlers come from useSignupWizard via props. */
export function CredentialsStep({
  name,
  setName,
  email,
  setEmail,
  password,
  setPassword,
  confirmPassword,
  setConfirmPassword,
  submitting,
  googleAuthEnabled,
  onCancel,
  onGoogle,
}: {
  name: string;
  setName: (v: string) => void;
  email: string;
  setEmail: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  confirmPassword: string;
  setConfirmPassword: (v: string) => void;
  submitting: boolean;
  googleAuthEnabled: boolean;
  onCancel: () => void;
  onGoogle: () => void;
}) {
  return (
    <>
      <p className="text-sm text-text-secondary">Sign up to start using Filestor.</p>

      <label className="block text-sm text-text-secondary">
        <span className="mb-1 block">Name</span>
        <input
          type="text"
          placeholder="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          autoComplete="name"
        />
      </label>
      <label className="block text-sm text-text-secondary">
        <span className="mb-1 block">Email</span>
        <input
          type="email"
          // Wizard-scoped name disambiguates this from a login
          // form for Chrome's autofill heuristic (which otherwise
          // ignores the field-level `autocomplete="new-password"`
          // when only one credential is saved for the domain).
          name="signup-email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          autoComplete="email"
          required
        />
      </label>
      <label className="block text-sm text-text-secondary">
        <span className="mb-1 block">Password</span>
        <input
          type="password"
          name="signup-new-password"
          placeholder="At least 8 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          autoComplete="new-password"
          minLength={8}
          required
        />
      </label>
      <label className="block text-sm text-text-secondary">
        <span className="mb-1 block">Confirm password</span>
        <input
          type="password"
          name="signup-confirm-password"
          placeholder="Type your password again"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          autoComplete="new-password"
          minLength={8}
          required
        />
      </label>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="flex-1 rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {submitting ? "Sending code..." : "Continue"}
        </button>
      </div>

      {googleAuthEnabled && (
        <>
          <div className="flex items-center gap-3 text-xs text-text-muted">
            <span className="h-px flex-1 bg-border" />
            <span>or</span>
            <span className="h-px flex-1 bg-border" />
          </div>
          <button
            type="button"
            onClick={onGoogle}
            className="flex w-full items-center justify-center gap-2 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-bg-hover"
          >
            <GoogleMark />
            Continue with Google
          </button>
        </>
      )}

      <p className="mt-auto text-center text-xs text-text-secondary">
        Already have an account?{" "}
        <a href="/login" className="text-accent hover:underline">
          Log in
        </a>
      </p>
    </>
  );
}
