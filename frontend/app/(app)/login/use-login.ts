"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { AUTH_ENABLED, authClient, signInWithGoogle, useAppSession } from "@/lib/auth-client";
import { useAuthActions } from "@/lib/hooks";
import { useApiTokenLoginContinuation } from "@/components/account/use-api-token-login-continuation";

import { approvalReturnStorage, consumeApprovalReturn, rememberApprovalReturn, enterApprovalReturn } from "@/lib/api-token-navigation";
import { HOME_PATH } from "@/lib/landing";

export function useLogin() {
  const authActions = useAuthActions();
  const tokenContinuation = useApiTokenLoginContinuation();
  const router = useRouter();
  const [approvalReturn] = useState(() => typeof window === "undefined" ? null : rememberApprovalReturn(window.location.search, approvalReturnStorage));
  const continued = useRef(false);
  const { data: session } = useAppSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  // Separate flag so the error renderer can show a styled "complete
  // your subscription" CTA with a real link instead of bare text.
  const [subscriptionRequired, setSubscriptionRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  // When the server requires a second factor, the password step succeeds
  // but no session cookie is issued — we move to the TOTP/backup-code step.
  //
  // OAuth-MFA users (twoFactorOAuthHook backend plugin) land here via
  // `?mfa=required`. Seed the state from the URL on first render so the
  // redirect-to-Home effect below sees it and doesn't bounce a
  // (theoretical) stale session past the MFA gate.
  const [twoFactorRequired, setTwoFactorRequired] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("mfa") === "required";
  });
  const [otpCode, setOtpCode] = useState("");
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (!AUTH_ENABLED) {
      router.replace(HOME_PATH);
      return;
    }
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("error") === "signup_disabled") {
        setError("No account exists for that Google identity. Use Sign up to create an account first.");
        params.delete("error");
        const qs = params.toString();
        window.history.replaceState(null, "", `/login${qs ? `?${qs}` : ""}`);
      }
    }

    authActions
      .config()
      .then((authConfig) => {
        setGoogleAuthEnabled(authConfig.googleAuthEnabled);
        setLoading(false);
      })
      .catch(() => {
        setGoogleAuthEnabled(false);
        setLoading(false);
      });
  }, [router]);

  useEffect(() => {
    // Don't bounce a session-holder to Home if they're in the middle
    // of an MFA challenge — they'd skip the second factor. In the real
    // OAuth flow the server hook already cleared the session before
    // redirecting here, but a stale tab / hand-crafted URL could carry
    // one over, and we'd rather render the TOTP form than silently bypass.
    if (tokenContinuation.ordinary && session && !twoFactorRequired && !continued.current) {
      continued.current = true;
      const destination = consumeApprovalReturn(approvalReturn, approvalReturnStorage);
      if (!enterApprovalReturn(destination)) router.replace(HOME_PATH);
    }
  }, [session, router, twoFactorRequired, tokenContinuation.ordinary, approvalReturn]);

  // Companion to the seeded state above: once mounted, strip `?mfa=required`
  // from the URL so refresh / back-button doesn't re-pin a stale state.
  // The state itself was seeded from the URL synchronously during the
  // useState initializer (see above).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("mfa") === "required") {
      params.delete("mfa");
      const qs = params.toString();
      window.history.replaceState(null, "", `/login${qs ? `?${qs}` : ""}`);
    }
  }, []);

  const handleSubmit = async () => {
    if (!tokenContinuation.ordinary) return;
    setError("");
    setSubscriptionRequired(false);
    const result = await authClient.signIn.email({ email, password });
    if (result.error) {
      // 402 PAYMENT_REQUIRED comes from the subscription-required hook:
      // the user authenticated successfully but their org has no live
      // Stripe subscription (and they're past the signup grace window).
      // Flip the dedicated flag so the render path can surface a real
      // /signup?resume=1 CTA instead of a stranded text message.
      const err = result.error as { status?: number; code?: string };
      if (err.status === 402 || err.code === "SUBSCRIPTION_REQUIRED") {
        setSubscriptionRequired(true);
        setError("");
        return;
      }
      setError("Invalid credentials");
      return;
    }
    // Better Auth's twoFactor plugin returns `twoFactorRedirect: true` in
    // the data payload when the user has 2FA enabled. The first-factor
    // password check succeeded; now we need the TOTP/backup code.
    const data = result.data as { twoFactorRedirect?: boolean } | undefined;
    if (data?.twoFactorRedirect) {
      setTwoFactorRequired(true);
      setError("");
    }
  };

  const handleVerifyTwoFactor = async () => {
    if (!tokenContinuation.ordinary) return;
    setError("");
    setSubscriptionRequired(false);
    setVerifying(true);
    try {
      const result = useBackupCode
        ? await authClient.twoFactor.verifyBackupCode({ code: otpCode })
        : await authClient.twoFactor.verifyTotp({ code: otpCode });
      const err = (result as { error?: { status?: number; code?: string; message?: string } }).error;
      if (err) {
        // Distinguish subscription-gate 402s from invalid-code errors.
        // The subscription-required-hook also matches /two-factor/verify-*
        // (closing the MFA bypass), so a valid TOTP from a user whose
        // org has no live sub returns 402+SUBSCRIPTION_REQUIRED — same
        // shape as the email/password path. Without this branch, the
        // user would see "That code didn't match" even though their
        // code WAS correct, and they'd never see the subscription
        // recovery banner.
        if (err.status === 402 || err.code === "SUBSCRIPTION_REQUIRED") {
          setSubscriptionRequired(true);
          // Drop them back to the email/password screen so the
          // banner renders inline with the rest of the recovery copy.
          setTwoFactorRequired(false);
          return;
        }
        setError(useBackupCode ? "That backup code didn't match" : "That code didn't match — try again");
      } else {
        // Unlock the session-holder redirect effect (guarded by
        // `!twoFactorRequired` to prevent a stale session from bypassing
        // the MFA gate). Without this, the user would stay stuck on the
        // TOTP form even after verification succeeded.
        setTwoFactorRequired(false);
      }
    } catch (err) {
      setError((err as Error).message ?? "Verification failed");
    } finally {
      setVerifying(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!tokenContinuation.ordinary) return;
    setError("");
    setSubscriptionRequired(false);
    try {
      await signInWithGoogle(approvalReturn ?? HOME_PATH);
    } catch (err) {
      setError((err as Error).message ?? "Couldn't start Google sign-in");
    }
  };

  const setCode = (value: string) => setOtpCode(useBackupCode ? value : value.replace(/[^0-9]/g, ""));
  const toggleCodeMode = () => { setUseBackupCode(value => !value); setOtpCode(""); setError(""); };
  const goHome = () => router.replace("/");

  return { email, setEmail, password, setPassword, error, subscriptionRequired, googleAuthEnabled, twoFactorRequired, otpCode, useBackupCode, verifying, handleSubmit, handleVerifyTwoFactor, handleGoogleSignIn, setCode, toggleCodeMode, goHome, tokenContinuation, tokenCheckUnknown: AUTH_ENABLED && tokenContinuation.state === "unknown", showLoading: loading || !tokenContinuation.ordinary };
}
