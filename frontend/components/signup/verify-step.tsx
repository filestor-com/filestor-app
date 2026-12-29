"use client";

/** Wizard step 2 — 8-character email verification code.
 *  Pure view: all state and handlers come from useSignupWizard via props. */
export function VerifyStep({
  email,
  code,
  setCode,
  submitting,
  onResend,
  onBack,
}: {
  email: string;
  code: string;
  setCode: (v: string) => void;
  submitting: boolean;
  onResend: () => void;
  onBack: () => void;
}) {
  return (
    <>
      <p className="text-sm text-text-secondary">
        We sent an 8-character code to <strong className="text-text-primary">{email}</strong>.
        Enter it below to verify your email. If this address already has a Filestor account,
        we emailed sign-in instructions instead.
      </p>

      <label className="block text-sm text-text-secondary">
        <span className="mb-1 block">Verification code</span>
        <input
          type="text"
          // Backend codes are uppercase alphanumeric from a 28-char
          // ambiguity-free alphabet (no 0/1/I/O/L/S/B/Z). Normalize
          // on input so users can paste with mixed case or stray
          // spaces and still get a match.
          inputMode="text"
          maxLength={8}
          placeholder="ACDE2345"
          value={code}
          // Backend alphabet is 23456789ACDEFGHJKMNPQRTUVWXY — digits
          // 0/1 and letters B/I/L/O/S/Z are excluded to avoid visual
          // confusion. Strip them on input so users who type "lookalike"
          // chars don't waste an attempt on the server.
          onChange={(e) =>
            setCode(
              e.target.value
                .toUpperCase()
                .replace(/[^2-9ACDEFGHJKMNPQRTUVWXY]/g, "")
                .slice(0, 8),
            )
          }
          className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-center text-2xl font-mono uppercase tracking-[0.35em] text-text-primary outline-none focus:border-accent"
          autoComplete="one-time-code"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="characters"
          autoFocus
          required
        />
      </label>

      <button
        type="button"
        onClick={onResend}
        disabled={submitting}
        className="self-start text-sm text-accent hover:underline disabled:opacity-60"
      >
        Resend code
      </button>

      <div className="mt-auto flex gap-2">
        <button
          type="button"
          onClick={onBack}
          className="flex-1 rounded-[var(--radius-button)] border border-border bg-bg-primary px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover"
        >
          Back
        </button>
        <button
          type="submit"
          disabled={submitting || code.length !== 8}
          className="flex-1 rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {submitting ? "Verifying..." : "Continue"}
        </button>
      </div>
    </>
  );
}
