"use client";

import { Suspense, useEffect, useState, FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useResetPassword } from "./use-reset-password";

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // J/5: an explicit, unchecked recovery choice bound to this reset only.
  const [revokeAllApiTokens, setRevokeAllApiTokens] = useState(false);
  const { message, error, submitting, requestSubmitted, requestReset, resetPassword } = useResetPassword(token);

  useEffect(() => {
    setPassword("");
    setRevokeAllApiTokens(false);
  }, [token]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => router.replace("/login"), 2000);
    return () => clearTimeout(timer);
  }, [message, router, token]);

  function handleRequestReset(e: FormEvent): void {
    e.preventDefault();
    void requestReset(email);
  }

  function handleReset(e: FormEvent): void {
    e.preventDefault();
    void resetPassword(password, revokeAllApiTokens);
  }

  return (
    <main className="flex h-screen items-center justify-center bg-bg-primary">
      {!token && !requestSubmitted && (
        <form
          onSubmit={handleRequestReset}
          className="w-full max-w-sm space-y-4 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
        >
          <h1 className="text-xl font-title font-medium text-text-primary">Forgot password</h1>
          <p className="text-sm text-text-secondary">
            Enter your email and we'll send you a link to reset your password.
          </p>
          {error && <p className="text-sm text-danger">{error}</p>}
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">Email</span>
            <input
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
              autoComplete="email"
              required
            />
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {submitting ? "Sending..." : "Send reset link"}
          </button>
          <a href="/login" className="block text-center text-sm text-text-secondary hover:text-accent">
            Back to login
          </a>
        </form>
      )}

      {!token && requestSubmitted && (
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-sm space-y-5 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
        >
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#059669"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M22 6 12 13 2 6" />
                <rect x="2" y="6" width="20" height="14" rx="2" />
              </svg>
            </div>
            <h1 className="text-xl font-title font-medium text-text-primary">Check your email</h1>
            <p className="text-sm text-text-secondary">
              If an account with that email exists, we've sent a password-reset link. Please check your inbox.
            </p>
          </div>
          <button
            type="button"
            onClick={() => router.replace("/login")}
            className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover"
          >
            Close
          </button>
        </div>
      )}

      {token && (
        <form
          onSubmit={handleReset}
          className="w-full max-w-sm space-y-4 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
        >
          <h1 className="text-xl font-title font-medium text-text-primary">Reset password</h1>
          {error && <p className="text-sm text-danger">{error}</p>}
          {message && <p className="text-sm text-green-600">{message}</p>}
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">New Password</span>
            <input
              type="password"
              placeholder="New Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
              autoComplete="new-password"
              required
            />
          </label>
          <div className="flex items-start gap-2">
            <input
              id="revoke-all-api-tokens"
              type="checkbox"
              checked={revokeAllApiTokens}
              onChange={(e) => setRevokeAllApiTokens(e.target.checked)}
              aria-describedby="revoke-all-api-tokens-help"
              className="mt-0.5"
            />
            <div>
              <label htmlFor="revoke-all-api-tokens" className="text-sm font-medium text-text-primary">
                Revoke all API tokens
              </label>
              <p id="revoke-all-api-tokens-help" className="text-xs text-text-secondary">
                Stops every SDK, CLI and MCP request that uses an API token you own, in every workspace.
                Requests already in progress may finish. Files, share links, published pages and billing are not changed,
                and signed-in browsers stay signed in.
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={submitting || !!message}
            className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {submitting ? "Resetting..." : "Reset password"}
          </button>
        </form>
      )}
    </main>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <main className="flex h-screen items-center justify-center bg-bg-primary">
          <div className="text-text-secondary">Loading...</div>
        </main>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
