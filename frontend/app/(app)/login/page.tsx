"use client";

import { useLogin } from "./use-login";
import { GoogleMark } from "@/components/google-mark";

export default function LoginPage() {
  const { email, setEmail, password, setPassword, error, subscriptionRequired, googleAuthEnabled, twoFactorRequired, otpCode, useBackupCode, verifying, handleSubmit, handleVerifyTwoFactor, handleGoogleSignIn, setCode, toggleCodeMode, goHome, tokenContinuation, tokenCheckUnknown, showLoading } = useLogin();

  if (tokenCheckUnknown) return <main className="mx-auto grid max-w-sm gap-4 p-8"><p role="status">Couldn't check whether a token verification is pending.</p><button type="button" onClick={() => void tokenContinuation.retry()}>Retry verification check</button><button type="button" onClick={tokenContinuation.chooseOrdinary}>Continue ordinary sign-in</button></main>;
  if (showLoading) {
    return (
      <main className="flex h-screen items-center justify-center bg-bg-primary">
        <div className="text-text-secondary">Loading...</div>
      </main>
    );
  }

  if (twoFactorRequired) {
    return (
      <main className="flex h-screen items-center justify-center bg-bg-primary">
        <form
          onSubmit={(event) => { event.preventDefault(); void handleVerifyTwoFactor(); }}
          className="w-full max-w-sm space-y-4 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
        >
          <h1 className="text-xl font-title font-medium text-text-primary">Two-factor authentication</h1>
          <p className="text-sm text-text-secondary">
            {useBackupCode
              ? "Enter one of your single-use backup codes."
              : "Enter the 6-digit code from your authenticator app."}
          </p>
          {error && <p className="text-sm text-danger">{error}</p>}
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">{useBackupCode ? "Backup code" : "Code"}</span>
            <input
              type="text"
              inputMode={useBackupCode ? "text" : "numeric"}
              autoComplete="one-time-code"
              pattern={useBackupCode ? undefined : "[0-9]*"}
              value={otpCode}
              onChange={(e) =>
                setCode(e.target.value)
              }
              maxLength={useBackupCode ? 24 : 8}
              autoFocus
              required
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 font-mono text-lg tracking-widest outline-none focus:border-accent"
            />
          </label>
          <button
            type="submit"
            disabled={verifying || otpCode.length < (useBackupCode ? 4 : 6)}
            className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {verifying ? "Verifying…" : "Continue"}
          </button>
          <button
            type="button"
            onClick={toggleCodeMode}
            className="w-full rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-hover"
          >
            {useBackupCode ? "Use authenticator code instead" : "Use a backup code instead"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="flex h-screen items-center justify-center bg-bg-primary">
      <form
        onSubmit={(event) => { event.preventDefault(); void handleSubmit(); }}
        className="w-full max-w-sm space-y-4 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-text-on-accent">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 7.5h16" />
              <path d="M4 12h16" />
              <path d="M4 16.5h10" />
              <path d="M18 16.5h2" />
              <path d="M18 7.5v9" />
            </svg>
          </div>
          <h1 className="text-xl font-title font-medium text-text-primary">Filestor</h1>
        </div>
        <p className="text-sm text-text-secondary">Log in to your account</p>
        {subscriptionRequired && (
          <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            <p className="font-medium">Your subscription needs attention</p>
            <p className="mt-1 text-xs text-danger/80">
              Sign-in is blocked because this account doesn&apos;t have an active
              subscription — typically a canceled or past-due plan. Please contact
              support to reactivate, or sign up again with a different email
              address.
            </p>
            {/*
              The new signup wizard (deferred account creation) means
              orphan-account-but-no-subscription can't be created for fresh
              signups — payment must succeed first. This banner now fires
              for: (a) canceled or past-due existing customers, (b)
              pre-refactor orphan rows still in the DB. Both need
              operator intervention; the prior /signup?resume=1 link
              didn't actually work for them (no session to resume).
            */}
          </div>
        )}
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
        <div className="block text-sm text-text-secondary">
          <div className="mb-1 flex items-baseline justify-between">
            <label htmlFor="login-password">Password</label>
            <a href="/reset-password" className="text-xs text-accent hover:underline">
              Forgot password?
            </a>
          </div>
          <input
            id="login-password"
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
            autoComplete="current-password"
            required
          />
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={goHome}
            className="flex-1 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex-1 rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover"
          >
            Log In
          </button>
        </div>
        {googleAuthEnabled && (
          <button
            type="button"
            onClick={() => { void handleGoogleSignIn(); }}
            className="flex w-full items-center justify-center gap-2 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-bg-hover"
          >
            <GoogleMark />
            Continue with Google
          </button>
        )}
        <a href="/support" className="block text-center text-sm text-accent hover:underline">Contact support</a>
      </form>
    </main>
  );
}
