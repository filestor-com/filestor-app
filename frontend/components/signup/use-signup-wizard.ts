"use client";

import { useEffect, useReducer, useRef, useState, type FormEvent, type SetStateAction } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AUTH_ENABLED, signOutUser, useAppSession } from "@/lib/auth-client";
import {
  useAuthActions,
  useBillingActions,
  useOrgActions,
  useSignupActions,
} from "@/lib/hooks";
import { SIGNUP_PLAN_STORAGE_KEY, type Plan } from "@/lib/plan";
import { checkPasswordBreached, pwnedPasswordMessage } from "@/lib/pwned-password";
import { getStripe } from "@/lib/stripe";
import { readSignupIntentToken, rememberSignupIntentToken } from "@/lib/signup-intent-storage";
import { HOME_PATH } from "@/lib/landing";

// If a user just OAuth'd in and their account was created MORE than this many
// milliseconds ago, treat the sign-up attempt as "account already exists".
const NEW_ACCOUNT_WINDOW_MS = 30_000;

const ACCOUNT_EXISTS_MESSAGE = "An account with this identity already exists. Please log in instead.";

const GOOGLE_SIGNUP_FAILED_MESSAGE = "Google sign-up didn't complete. Please try again, or sign up with your email.";

// The Google signup callback (`handleSignupGoogleCallback`) redirects a
// failure to `/signup?error=<code>` with one of these fixed codes. Only this
// table's copy is ever shown — never the parameter's value, which anyone can
// put in a link (MED-675, docs/design/signup-google-error-messages.md).
const GOOGLE_SIGNUP_ERRORS: Record<string, { message: string; accountExists: boolean }> = {
  "google-disabled": {
    message: "Google sign-up isn't available on this server. Sign up with your email instead.",
    accountExists: false,
  },
  "google-state": {
    message: "Your Google sign-up session expired. Please try again.",
    accountExists: false,
  },
  "google-canceled": {
    message: "Google sign-up was canceled. Try again, or sign up with your email.",
    accountExists: false,
  },
  "google-failed": { message: GOOGLE_SIGNUP_FAILED_MESSAGE, accountExists: false },
  "google-account-exists": { message: ACCOUNT_EXISTS_MESSAGE, accountExists: true },
};

/** Fixed copy for a `?error=` code from the Google signup callback. An
 *  unknown code gets the generic failure copy; the code itself is never
 *  part of the result. */
export function googleSignupErrorMessage(code: string): { message: string; accountExists: boolean } {
  return Object.hasOwn(GOOGLE_SIGNUP_ERRORS, code)
    ? GOOGLE_SIGNUP_ERRORS[code]
    : { message: GOOGLE_SIGNUP_FAILED_MESSAGE, accountExists: false };
}

// Steps:
//  1 — credentials (email/password + HIBP)
//  2 — email verification code
//  3 — plan selection
//  4 — payment (Stripe Elements) — only shown when Stripe is configured
//  5 — done (success summary)
//
// When Stripe is NOT configured (dev, self-hosted without billing) step 4
// is skipped: step 3 Continue goes straight to step 5 and the totalSteps
// label drops from 5 to 4. The numbering on the UI is always continuous —
// users never see "Step 4 of 5" jump to "Step 5 of 5" with a missing 4.
export type SignupStep = 1 | 2 | 3 | 4 | 5;

export type SignupPhase =
  | "loading"
  | "credentials"
  | "verification"
  | "plan"
  | "payment"
  | "completion-check"
  | "done";

type SignupWorkflow = {
  phase: SignupPhase;
  error: string;
  submitting: boolean;
  accountExists: boolean;
};

type SignupWorkflowAction =
  | { type: "phase"; phase: SignupPhase }
  | { type: "loading"; loading: boolean }
  | { type: "verifying-completion"; verifying: boolean }
  | { type: "error"; error: string }
  | { type: "submitting"; submitting: boolean }
  | { type: "account-exists"; accountExists: boolean };

const PHASE_STEP: Record<Exclude<SignupPhase, "loading" | "completion-check">, SignupStep> = {
  credentials: 1,
  verification: 2,
  plan: 3,
  payment: 4,
  done: 5,
};

const STEP_PHASE: Record<SignupStep, Exclude<SignupPhase, "loading" | "completion-check">> = {
  1: "credentials",
  2: "verification",
  3: "plan",
  4: "payment",
  5: "done",
};

function signupWorkflowReducer(state: SignupWorkflow, action: SignupWorkflowAction): SignupWorkflow {
  switch (action.type) {
    case "phase":
      if (state.phase === action.phase && (action.phase === "credentials" || !state.accountExists)) return state;
      return {
        ...state,
        phase: action.phase,
        // Account-exists belongs only to the credentials recovery state.
        accountExists: action.phase === "credentials" ? state.accountExists : false,
      };
    case "error":
      return state.error === action.error ? state : { ...state, error: action.error };
    case "loading":
      if (action.loading) return state.phase === "loading" ? state : { ...state, phase: "loading" };
      return state.phase === "loading" ? { ...state, phase: "credentials" } : state;
    case "verifying-completion":
      if (action.verifying) return state.phase === "completion-check" ? state : { ...state, phase: "completion-check" };
      return state.phase === "completion-check" ? { ...state, phase: "credentials" } : state;
    case "submitting":
      return state.submitting === action.submitting ? state : { ...state, submitting: action.submitting };
    case "account-exists":
      return state.accountExists === action.accountExists ? state : { ...state, accountExists: action.accountExists };
  }
}

/** ViewModel for the /signup wizard — owns all workflow state, the
 *  OAuth/session routing effects, and every backend call (via the domain
 *  action hooks, never `lib/api` directly). The wizard component renders
 *  from this bag; step components are props-driven views. */
export function useSignupWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const authActions = useAuthActions();
  const billingActions = useBillingActions();
  const orgActions = useOrgActions();
  const signupActions = useSignupActions();
  // `?resume=1` arrives when a logged-in user with an unfinished subscription
  // clicks "Complete subscription" from /billing. We skip the
  // account-already-exists flow and drop them at the plan picker.
  const isResuming = searchParams?.get("resume") === "1";
  // `?completed=1` arrives when Stripe's checkout return_url is hit — only
  // happens on redirect-based 3DS authentication. Payment has succeeded;
  // we jump straight to step 5 (success summary) rather than restarting
  // the wizard.
  const isCompleted = searchParams?.get("completed") === "1";
  // `?sessionId=X` accompanies `?completed=1` on 3DS-redirect returns —
  // Stripe templates {CHECKOUT_SESSION_ID} into the return URL we set on
  // the anonymous checkout endpoint. The wizard uses this to complete the
  // server-side signup intent and mint the Better Auth session after payment.
  const completedSessionId = searchParams?.get("sessionId") ?? null;
  // `?error=<code>` arrives when the Google signup callback failed; mapped
  // to fixed copy by `googleSignupErrorMessage`.
  const googleErrorCode = searchParams?.get("error") ?? null;
  const [signupIntentFromHash, setSignupIntentFromHash] = useState<string | null>(null);
  const signupIntentFromQuery = searchParams?.get("intent") ?? signupIntentFromHash;
  const { data: session, isPending: sessionPending, refetch: refetchSession } = useAppSession();
  const [workflow, dispatchWorkflow] = useReducer(signupWorkflowReducer, {
    phase: isCompleted ? "completion-check" : "loading",
    error: "",
    submitting: false,
    accountExists: false,
  });
  const stablePhase = workflow.phase === "loading" || workflow.phase === "completion-check"
    ? "credentials"
    : workflow.phase;
  const step = PHASE_STEP[stablePhase];
  const error = workflow.error;
  const submitting = workflow.submitting;
  const accountExists = workflow.accountExists;
  const loading = workflow.phase === "loading";
  const verifyingCompletion = workflow.phase === "completion-check";
  const setStep = (value: SetStateAction<SignupStep>) => {
    const next = typeof value === "function" ? value(step) : value;
    dispatchWorkflow({ type: "phase", phase: STEP_PHASE[next] });
  };
  const setError = (value: string) => dispatchWorkflow({ type: "error", error: value });
  const setSubmitting = (value: boolean) => dispatchWorkflow({ type: "submitting", submitting: value });
  const setAccountExists = (value: boolean) => dispatchWorkflow({ type: "account-exists", accountExists: value });
  const setLoading = (value: boolean) => dispatchWorkflow({ type: "loading", loading: value });
  const setVerifyingCompletion = (value: boolean) => dispatchWorkflow({ type: "verifying-completion", verifying: value });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [signupToken, setSignupToken] = useState<string | null>(null);
  const [intentToken, setIntentToken] = useState<string | null>(signupIntentFromQuery);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  const [stripeEnabled, setStripeEnabled] = useState(false);
  const [plan, setPlan] = useState<Plan>("individual");
  // Set when /api/signup/complete finished the signup but issued no
  // session (the account already existed and the backend's re-check of
  // the MFA / ban / subscription sign-in rules refused one) — step 5's
  // button then goes to /login, where the normal flow applies them.
  const [requiresLogin, setRequiresLogin] = useState(false);
  // True while we're verifying a `?completed=1` arrival against the
  // backend's subscription state. Prevents step 5 from rendering
  // "You're all set!" before we've confirmed the subscription is actually
  // live — both for the legitimate post-3DS-redirect path (where the
  // webhook may not have landed yet, but `ensureLocalSubscriptionMirror`
  // will pull fresh state from Stripe) and as a UX guard against a fake
  // `?completed=1` URL.

  // One-shot guard for the `?completed=1 && !session` branch. The
  // session-routing effect re-runs whenever Better Auth's `useAppSession`
  // toggles `data` between null and undefined during cookie refresh; we
  // only want to show the "contact support" message once per mount.
  const completedNoSessionHandled = useRef(false);

  // Total number of steps the user sees in the wizard. Drops to 4 when
  // Stripe isn't configured (e.g. self-hosted without billing or dev mode
  // without Stripe env vars). See the Step union doc-comment above.
  const totalSteps = stripeEnabled ? 5 : 4;

  // True when there's an authenticated session. The only way to reach later
  // steps with a session is via Google OAuth (the email/password flow defers
  // account creation until step 3 Continue). Gates Back behavior on step 3.
  const hasActiveSession = Boolean(session?.user?.id);

  const rememberIntentToken = (token: string | null) => {
    setIntentToken(token);
    rememberSignupIntentToken(token);
  };

  const readRememberedIntentToken = readSignupIntentToken;

  const completeSignup = async (sessionId: string) => {
    const token = intentToken ?? readRememberedIntentToken();
    if (!token) {
      throw new Error("Signup session expired. Please restart signup.");
    }
    const result = await signupActions.complete({ sessionId, intentToken: token });
    setEmail(result.email);
    setName(result.name);
    if (result.plan === "individual" || result.plan === "team") setPlan(result.plan);
    setRequiresLogin(result.requiresLogin === true);
    rememberIntentToken(null);
    return result;
  };

  useEffect(() => {
    if (!AUTH_ENABLED) {
      router.replace(HOME_PATH);
      return;
    }

    // Parallel: auth config (Google enabled?) + Stripe config (billing
    // enabled?). The wizard renders once both have settled so the step
    // labels and totalSteps don't flicker.
    Promise.all([
      authActions.config().catch(() => ({ googleAuthEnabled: false } as const)),
      billingActions.config().catch(() => ({ enabled: false } as const)),
    ]).then(([authConfig, stripeConfig]) => {
      setGoogleAuthEnabled(authConfig.googleAuthEnabled);
      setStripeEnabled(stripeConfig.enabled);
      setLoading(false);
      // Per Stripe's optimization guidance: kick off the Stripe.js script
      // load + constructor init NOW, while the user is still on step 1.
      // By the time they walk through email-verify → plan-pick → payment
      // (~10+ seconds), Stripe.js is already loaded and PaymentStep's
      // getStripe() call returns the cached promise instantly. Without
      // this prefetch, the script load happens when PaymentStep mounts
      // and blocks first paint of the PaymentElement.
      if (stripeConfig.enabled) {
        void getStripe();
      }
    });
  }, [router, authActions, billingActions]);

  // Show the Google callback's failure once, then drop `?error=` from the
  // URL so a reload or bookmark doesn't show it again. Clearing the param
  // re-runs this with `null`, which leaves the message in place.
  useEffect(() => {
    // Only an absent param is "no error"; `?error=` (empty) is an unknown
    // code and gets the generic copy like any other.
    if (googleErrorCode === null) return;
    const { message, accountExists: exists } = googleSignupErrorMessage(googleErrorCode);
    setError(message);
    setAccountExists(exists);
    router.replace("/signup");
  }, [router, googleErrorCode]);

  useEffect(() => {
    const hash = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash;
    const token = new URLSearchParams(hash).get("intent");
    if (token) setSignupIntentFromHash(token);
  }, []);

  useEffect(() => {
    if (!signupIntentFromQuery) return;
    setLoading(true);
    setError("");
    signupActions.getIntent(signupIntentFromQuery)
      .then((intent) => {
        rememberIntentToken(signupIntentFromQuery);
        setEmail(intent.email);
        setName(intent.name);
        if (intent.plan === "individual" || intent.plan === "team") {
          setPlan(intent.plan);
        }
        setStep(3);
        router.replace("/signup");
      })
      .catch((err) => {
        setError((err as Error).message ?? "Signup session expired. Please start over.");
        setStep(1);
      })
      .finally(() => setLoading(false));
  }, [router, signupIntentFromQuery]);

  // After OAuth, treat the session as a sign-up only if the user was created
  // within NEW_ACCOUNT_WINDOW_MS — otherwise it's a Google user that already
  // existed (Better Auth de-dupes by provider account id).
  useEffect(() => {
    // `loading` gates on the auth/billing config fetch: the resume branch
    // below reads `stripeEnabled`, and if the session resolved first this
    // effect would route with the initial `false` and never re-check (it
    // stops at step > 1). The `?completed=1` paths start in
    // "completion-check", not "loading", so they are not held back.
    if (!AUTH_ENABLED || sessionPending || loading) return;
    // Entry-point routing only runs while the wizard is on step 1. Once the
    // user has progressed (OAuth-just-created jumped to step 3, resume put
    // them on step 3, or they've walked steps 1→2 themselves), don't re-
    // evaluate this logic on every re-render — a `?resume=1` flag flip or
    // a session refresh would otherwise route an in-flight wizard user
    // through the ACCOUNT_EXISTS / signOut path unexpectedly.
    if (step > 1) return;
    const user = session?.user;

    if (isCompleted && completedSessionId && !user?.id) {
      if (completedNoSessionHandled.current) return;
      completedNoSessionHandled.current = true;
      setVerifyingCompletion(true);
      void (async () => {
        try {
          await completeSignup(completedSessionId);
          try {
            localStorage.removeItem(SIGNUP_PLAN_STORAGE_KEY);
          } catch { /* harmless */ }
          router.replace("/signup");
          setStep(5);
        } catch (err) {
          setError(
            `${(err as Error).message ?? "Couldn't create your account"}. ` +
            "Please contact support if your card was charged.",
          );
          router.replace("/signup");
          setStep(1);
        } finally {
          setVerifyingCompletion(false);
        }
      })();
      return;
    }
    if (isCompleted && !user?.id) {
      setError("Payment return was missing a checkout session. Please restart signup.");
      window.history.replaceState(null, "", "/signup");
      setVerifyingCompletion(false);
      return;
    }
    if (!user?.id) return;

    const createdAtRaw = (user as { createdAt?: string | Date | null }).createdAt;
    const createdAtMs = createdAtRaw ? new Date(createdAtRaw).getTime() : NaN;
    const wasJustCreated = Number.isFinite(createdAtMs) && Date.now() - createdAtMs <= NEW_ACCOUNT_WINDOW_MS;

    if (isCompleted) {
      // Legacy authenticated completion path. New payment-first signups
      // normally complete without an existing Better Auth session.
      if (user.email) setEmail((current) => current || user.email!);
      const sessionName = (user as { name?: string | null }).name;
      if (sessionName) setName((current) => current || sessionName);
      try {
        const stashed = localStorage.getItem(SIGNUP_PLAN_STORAGE_KEY);
        if (stashed === "individual" || stashed === "team") {
          setPlan(stashed);
        }
      } catch { /* harmless */ }
      setVerifyingCompletion(true);
      // Cancellation guard: if the effect re-runs (e.g., URL changes
      // mid-verify) or the component unmounts before the API resolves,
      // skip the state writes from the stale call. Same pattern as
      // PaymentStep's mount effect.
      let cancelled = false;
      void (async () => {
        try {
          // 3DS RESUME: if Stripe templated a sessionId into the return
          // URL AND the user has a session (OAuth path), call attach
          // BEFORE checking subscription state — the webhook deliberately
          // no-ops for signupFlow=new sessions, so without this the
          // org's Stripe linkage would never be written and
          // res.hasSubscription would always be false.
          if (completedSessionId) {
            try {
              await completeSignup(completedSessionId);
            } catch (attachErr) {
              if (cancelled) return;
              // Attach is the load-bearing call here. If it fails (e.g.,
              // session-email mismatch, payment not actually complete),
              // surface the message rather than continuing to the
              // subscription check which would mask the real cause.
              setError(
                `Couldn't finalize subscription: ${(attachErr as Error).message ?? "unknown error"}. ` +
                "Please contact support if your card was charged.",
              );
              setStep(3);
              return;
            }
          }
          const res = await billingActions.subscription();
          if (cancelled) return;
          if (res.enabled && !res.hasSubscription) {
            // Either a fake `?completed=1` URL or a payment that didn't
            // actually go through. Drop them back at the plan picker with
            // a clear message rather than falsely confirming success.
            setError("We couldn't confirm your subscription. Please complete payment to continue.");
            setStep(3);
            return;
          }
          // Subscription is live (or Stripe is disabled, in which case the
          // wizard's no-Stripe legacy path applies and we trust the param).
          // Clear the localStorage stash since the wizard is now complete.
          try {
            localStorage.removeItem(SIGNUP_PLAN_STORAGE_KEY);
          } catch { /* harmless */ }
          // Strip `?completed=1` from the URL so a reload or bookmark
          // doesn't re-trigger verification, and the address bar shows
          // a clean /signup again.
          router.replace("/signup");
          setStep(5);
        } catch (err) {
          if (cancelled) return;
          setError((err as Error).message ?? "Couldn't confirm your subscription.");
          setStep(3);
        } finally {
          if (!cancelled) setVerifyingCompletion(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (wasJustCreated || isResuming) {
      // Two paths converge here:
      //   - Legacy just-created OAuth user → skip step 2 and land on plan
      //     selection.
      //   - Resume flow → existing account picking up an unfinished
      //     subscription. Pre-fill name/email from the session so step 3's
      //     transitions and step 4's billing details have the right values.
      // Don't clobber the user if they've already advanced past plan
      // selection (payment / done).
      //
      // Both paths need name/email populated from the session so the
      // plan/payment screens and summary card are not blank.
      if (user.email) setEmail((current) => current || user.email!);
      const sessionName = (user as { name?: string | null }).name;
      if (sessionName) setName((current) => current || sessionName);
      if (isResuming) {
        // Restore the plan the user originally picked before bailing at
        // step 4. Falls through to whatever's currently in state if the
        // stash is missing or unreadable — the user gets to re-pick.
        try {
          const stashed = localStorage.getItem(SIGNUP_PLAN_STORAGE_KEY);
          if (stashed === "individual" || stashed === "team") {
            setPlan(stashed);
          }
        } catch { /* harmless */ }
      }
      if (isResuming && stripeEnabled && !intentToken && !readRememberedIntentToken()) {
        setError("Signup session expired. Please restart signup.");
        void signOutUser().catch(() => {});
        setStep(1);
        return;
      }
      setStep((current) => (current > 3 ? current : 3));
      return;
    }

    // Existing account walked into the sign-up flow. Sign them back out so
    // they're not silently authenticated under the wrong intent, and surface
    // the "log in instead" message.
    setAccountExists(true);
    setError(ACCOUNT_EXISTS_MESSAGE);
    void signOutUser().catch(() => {
      // Best-effort — even if signOut fails, the error message + Log In
      // link gives the user a recoverable path.
    });
  }, [session, sessionPending, loading, router, isResuming, isCompleted, completedSessionId, step]);

  /** Step 1 → step 2: validate credentials, run HIBP, then dispatch the
   *  verification email. No account is created server-side yet. */
  const handleCredentialsSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setAccountExists(false);
    if (password !== confirmPassword) {
      setError("Passwords don't match. Re-enter both fields to confirm.");
      return;
    }
    setSubmitting(true);
    const pwned = await checkPasswordBreached(password);
    if (pwned.breached) {
      setSubmitting(false);
      setError(pwnedPasswordMessage(pwned.count));
      return;
    }
    try {
      await signupActions.sendVerification(email, name.trim() || email.split("@")[0]);
      setSubmitting(false);
      setCode("");
      setStep(2);
    } catch (err) {
      setSubmitting(false);
      const message = (err as Error).message ?? "Couldn't send verification email";
      if (/already exists/i.test(message)) {
        setAccountExists(true);
        setError(ACCOUNT_EXISTS_MESSAGE);
      } else {
        setError(message);
      }
    }
  };

  /** Step 2 → step 3: confirm the code and prepare the payment-first signup intent. */
  const handleVerifyCode = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const { token } = await signupActions.verifyCode(email, code.trim());
      if (stripeEnabled) {
        const intent = await signupActions.createEmailIntent({
          email,
          name: name.trim() || email.split("@")[0],
          password,
          signupToken: token,
        });
        rememberIntentToken(intent.intentToken);
        setSignupToken(null);
      } else {
        setSignupToken(token);
      }
      setSubmitting(false);
      setStep(3);
    } catch (err) {
      setSubmitting(false);
      setError((err as Error).message ?? "That code didn't work");
    }
  };

  const handleResendCode = async () => {
    setError("");
    setSubmitting(true);
    try {
      await signupActions.sendVerification(email, name.trim() || email.split("@")[0]);
      setSubmitting(false);
      setCode("");
    } catch (err) {
      setSubmitting(false);
      setError((err as Error).message ?? "Couldn't resend the code");
    }
  };

  const handleGoogle = () => {
    setError("");
    setAccountExists(false);
    // Relative path → browser navigates same-origin to the frontend host,
    // Next.js rewrites() proxies the request server-to-server to the
    // backend's /api/signup/google/start (which 302s to Google OAuth).
    // Avoids embedding the backend URL in the bundle, which would re-open
    // the cross-origin path and the CORS preflight surface.
    const url = "/api/signup/google/start";
    window.dispatchEvent(new CustomEvent("filestor:signup-google-start", { detail: url }));
    try {
      window.location.assign(url);
    } catch {
      // jsdom cannot perform real navigation; browsers will navigate.
    }
  };

  const handleCancel = () => {
    router.replace("/");
  };

  /** Back: from step 3 with an OAuth session → signOut + step 1. From step 3
   *  for an email user → step 1 (re-verify on a future attempt). From step 2
   *  → step 1. We deliberately collapse back-from-step-3-email all the way to
   *  step 1 rather than step 2; their verification was consumed by step 2's
   *  Continue, so step 2 would dead-end without a fresh code.
   *
   *  From step 4 (payment) → step 3 (plan). The Checkout Session is
   *  abandoned; the next step-4 entry mints a fresh one. The plan choice
   *  is preserved so the user doesn't have to re-pick. */
  const handleBack = async () => {
    setError("");
    if (step === 4) {
      setStep(3);
      return;
    }
    if (step === 3 && hasActiveSession) {
      await signOutUser().catch(() => {});
      setStep(1);
      return;
    }
    if (step === 3) {
      setSignupToken(null);
      rememberIntentToken(null);
      setCode("");
      setStep(1);
      return;
    }
    if (step === 2) {
      setCode("");
      setStep(1);
      return;
    }
  };

  /** Step 3 Continue: persist the plan choice and advance. With Stripe
   *  enabled, the Better Auth account is created only after payment is
   *  confirmed by `/api/signup/complete`. */
  const handlePlanContinue = async (e: FormEvent) => {
    e.preventDefault();
    setError("");

    try {
      localStorage.setItem(SIGNUP_PLAN_STORAGE_KEY, plan);
    } catch { /* harmless */ }

    if (stripeEnabled) {
      if (!intentToken) {
        setError("Signup session expired. Please start over.");
        setStep(1);
        return;
      }
      rememberIntentToken(intentToken);
      setStep(4);
      return;
    }
    // No-Stripe legacy flow (self-hosted without billing): create the
    // account NOW since there's no payment step coming. Email path
    // only — OAuth users already have a session.
    if (!hasActiveSession) {
      if (!signupToken) {
        setError("Verification expired. Please start over.");
        setStep(1);
        return;
      }
      setSubmitting(true);
      const { error: signUpError } = await signupActions.signUp({
        email,
        password,
        name: name.trim() || email.split("@")[0],
        signupToken,
      });
      setSubmitting(false);
      if (signUpError) {
        const message = signUpError.message ?? "Sign-up failed";
        if (/already|exist/i.test(message)) {
          setAccountExists(true);
          setError(ACCOUNT_EXISTS_MESSAGE);
          setStep(1);
        } else if (/verification required/i.test(message)) {
          setError(message);
          setSignupToken(null);
          setStep(1);
        } else {
          setError(message);
        }
        return;
      }
    }
    setStep(5);
  };

  /** Step 4 (payment) success — inline confirmation path only. Redirect
   *  confirmations return through the `?completed=1&sessionId=...` effect. */
  const handlePaymentSuccess = async (sessionId: string) => {
    setError("");
    setSubmitting(true);
    try {
      await completeSignup(sessionId);
      try {
        localStorage.removeItem(SIGNUP_PLAN_STORAGE_KEY);
      } catch { /* harmless */ }
      setStep(5);
    } catch (err) {
      const message = (err as Error).message ?? "Couldn't finalize subscription";
      setError(`${message}. Your card was charged — please contact support.`);
    } finally {
      setSubmitting(false);
    }
  };

  /** Step 5 "Go to Filestor": apply the plan against the org and route
   *  the user to Home (or /login when completion issued no session —
   *  see `requiresLogin`). When Stripe is enabled, the Checkout Session
   *  webhook handler syncs metadata.plan async; the setPlan call here is a
   *  no-op fallback for the non-Stripe legacy path. */
  const handleEnterApp = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (!stripeEnabled) {
        await orgActions.setPlan(plan).catch(() => {/* best-effort */});
      }
      try { localStorage.removeItem(SIGNUP_PLAN_STORAGE_KEY); } catch {}
      // Completion issued no session (a guard tripped) — the normal login
      // flow takes it from here; there's no session to refresh.
      if (requiresLogin) {
        router.replace("/login");
        return;
      }
      // Both account-creating paths set the session cookie outside Better
      // Auth's client (a raw fetch to /api/auth/sign-up/email so the
      // X-Signup-Token header rides along; /api/signup/complete on the paid
      // path), so the shared useSession() store can still hold the wizard's
      // anonymous result. Refresh it before the soft navigation, or
      // the shell's guard reads the stale null and bounces to /login.
      try {
        await refetchSession?.();
      } catch {
        // The refresh failed, so the store may still be stale. A soft
        // navigation would bounce to /login; a full page load re-reads the
        // session from the cookie that was just set.
        window.location.assign(HOME_PATH);
        return;
      }
      router.replace(HOME_PATH);
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    step === 1 ? "Create your account" :
    step === 2 ? "Check your email" :
    step === 3 ? "Pick a plan" :
    step === 4 ? "Payment details" :
    "You're all set!";

  // Step 4 (payment) has its own internal Continue button inside the
  // PaymentStep component (it needs to live INSIDE the Stripe <Elements>
  // provider). For everything else, the form's submit triggers the
  // step-specific handler.
  const onSubmit =
    step === 1 ? handleCredentialsSubmit :
    step === 2 ? handleVerifyCode :
    step === 3 ? handlePlanContinue :
    step === 5 ? handleEnterApp :
    (e: FormEvent) => { e.preventDefault(); /* step 4 handles its own */ };

  return {
    step,
    totalSteps,
    title,
    error,
    accountExists,
    submitting,
    loading,
    verifyingCompletion,
    name,
    setName,
    email,
    setEmail,
    password,
    setPassword,
    confirmPassword,
    setConfirmPassword,
    code,
    setCode,
    plan,
    setPlan,
    requiresLogin,
    intentToken,
    googleAuthEnabled,
    stripeEnabled,
    onSubmit,
    handleResendCode,
    handleGoogle,
    handleCancel,
    handleBack,
    handlePaymentSuccess,
    setError,
    setSubmitting,
  };
}
