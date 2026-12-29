"use client";

import { useInvitationAcceptance, MISSING_LINK_MESSAGE } from "./use-invitation-acceptance";
import { GoogleMark } from "@/components/google-mark";

/** Two-step flow:
 *    1. "form"   — choose a path (Google OAuth or username/password) to
 *                  claim the invitation.
 *    2. "welcome" — confirmation screen after acceptance. Acknowledges the
 *                   workspace they joined and takes them to Home.
 *
 *  Google OAuth uses a query-param round trip: the button kicks off
 *  Google sign-in with `callbackURL=/accept-invitation/<id>?oauth=1`, the
 *  page sees both the session AND the flag on return, and POSTs to the
 *  new /api/accept-invitation/oauth endpoint to validate the email match
 *  and create the membership. */
export default function AcceptInvitationPage() {
  const { invitation, invitationError, googleAuthEnabled, step, welcomeData, name, setName, password, setPassword, confirmPassword, setConfirmPassword, error, submitting, sessionEmail, showSignedInAccept, acceptWithCurrentSession, handleGoogleSignIn, handleSubmit, openWorkspace, notice, hasAcceptanceToken } = useInvitationAcceptance();

  // Header title mirrors /signup wizard's title ternary: generic per
  // step (no per-user personalization in the header itself — the hero
  // block inside the body handles the personalized welcome the same way
  // /signup step 5 does).
  const title = step === "welcome"
    ? "You're all set!"
    : invitation
      ? `Join ${invitation.organizationName}`
      : "Accept Invitation";

  const subtitleStep = step === "welcome" ? "All set" : "Invitation";

  const formSubtitle = invitation
    ? `You've been invited to join ${invitation.organizationName} as ${invitation.role}.`
    : "Create your account to join the workspace.";

  return (
    <main className="flex h-screen items-center justify-center bg-bg-primary">
      <form
        onSubmit={(event) => { event.preventDefault(); void handleSubmit(); }}
        // Same min-height + width as the /signup wizard so the dialog
        // doesn't visually pop between sibling auth flows.
        className="flex w-full min-h-[560px] max-w-sm flex-col space-y-4 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
      >
        {/* Logo + title block mirrors /signup step 1 verbatim — same
            40x40 accent-filled square with the explorer-bars mark, same
            heading typography, plus a "Step 1 of 1" indicator so the
            layout matches even though there's no multi-step wizard. */}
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
          <div className="flex-1">
            <h1 className="text-xl font-title font-medium text-text-primary">{title}</h1>
            <p className="text-xs text-text-muted">{subtitleStep}</p>
          </div>
        </div>

        {error && (
          <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            <p>{error}</p>
          </div>
        )}
        {invitationError && (
          <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            <p>{invitationError}</p>
          </div>
        )}
        {notice && step !== "welcome" && (
          <div className="rounded-[var(--radius-input)] border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm text-amber-700">
            {notice}
          </div>
        )}

        {step === "form" && showSignedInAccept && (
          <>
            <p className="text-sm text-text-secondary">{formSubtitle}</p>
            <div className="flex-1 rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary p-4 text-sm">
              <div className="flex justify-between border-b border-border-subtle py-2">
                <span className="text-text-muted">Signed in as</span>
                <span className="text-text-primary">{sessionEmail}</span>
              </div>
              <div className="flex justify-between border-b border-border-subtle py-2">
                <span className="text-text-muted">Workspace</span>
                <span className="text-text-primary">{invitation?.organizationName}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-text-muted">Role</span>
                <span className="text-text-primary capitalize">{invitation?.role}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { void acceptWithCurrentSession(); }}
              disabled={submitting}
              className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {submitting ? "Joining..." : `Join ${invitation?.organizationName ?? "workspace"}`}
            </button>
            <p className="mt-auto text-center text-xs text-text-secondary">
              Not you?{" "}
              <a href="/login" className="text-accent hover:underline">
                Sign in with a different account
              </a>
            </p>
          </>
        )}

        {step === "form" && !showSignedInAccept && invitation?.status === "pending" && (
          <>
            <p className="text-sm text-text-secondary">{formSubtitle}</p>

            {!hasAcceptanceToken && (
              <div
                role="status"
                className="rounded-[var(--radius-input)] border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm text-amber-700"
              >
                {MISSING_LINK_MESSAGE}
              </div>
            )}

            {hasAcceptanceToken && (
              <>
                {/* Field order + styling lifted verbatim from /signup step 1.
                    Email is disabled because the invitation chose it. */}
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
                    value={invitation.email}
                    disabled
                    className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-muted outline-none"
                  />
                </label>
                <label className="block text-sm text-text-secondary">
                  <span className="mb-1 block">Password</span>
                  <input
                    type="password"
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
                    placeholder="Type your password again"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
                >
                  {submitting ? "Creating account..." : "Accept & Join"}
                </button>
              </>
            )}

            {googleAuthEnabled && (
              <>
                {/* Divider style + Google button copy lifted verbatim
                    from /signup step 1 so the two flows feel like the
                    same product surface. */}
                <div className="flex items-center gap-3 text-xs text-text-muted">
                  <span className="h-px flex-1 bg-border" />
                  <span>or</span>
                  <span className="h-px flex-1 bg-border" />
                </div>
                <button
                  type="button"
                  onClick={() => { void handleGoogleSignIn(); }}
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-bg-hover disabled:opacity-60"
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
        )}

        {step === "welcome" && welcomeData && (
          <>
            {/* Hero matches /signup step 5: centered emerald success
                badge + personalized welcome heading + short subtitle.
                Tests look for `getByRole("heading", { name: /Welcome
                to <Workspace>, <Name>./ })` against the <h2>. */}
            <div className="flex flex-col items-center gap-3 pt-2 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100">
                <svg
                  width="28"
                  height="28"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              </div>
              <h2 className="text-lg font-semibold text-text-primary">
                Welcome to {welcomeData.organizationName}, {(welcomeData.name || welcomeData.email.split("@")[0]).split(" ")[0]}.
              </h2>
              <p className="text-sm text-text-secondary">
                Your account is ready. Here's a summary of your membership.
              </p>
            </div>

            {/* Membership summary card */}
            <div className="flex-1 rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary p-4 text-sm">
              <div className="flex justify-between border-b border-border-subtle py-2">
                <span className="text-text-muted">Name</span>
                <span className="text-text-primary">{welcomeData.name}</span>
              </div>
              <div className="flex justify-between border-b border-border-subtle py-2">
                <span className="text-text-muted">Email</span>
                <span className="text-text-primary">{welcomeData.email}</span>
              </div>
              <div className="flex justify-between border-b border-border-subtle py-2">
                <span className="text-text-muted">Workspace</span>
                <span className="text-text-primary">{welcomeData.organizationName}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-text-muted">Role</span>
                <span className="text-text-primary capitalize">{welcomeData.role}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { void openWorkspace(); }}
              className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover"
            >
              Go to Filestor
            </button>
          </>
        )}

      </form>
    </main>
  );
}
