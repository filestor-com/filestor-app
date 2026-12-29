"use client";

import { useEffect, useState } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import { AUTH_ENABLED, startInvitationGoogleSignIn, useAppSession } from "@/lib/auth-client";
import { useAuthActions, useInvitationActions } from "@/lib/hooks";
import { checkPasswordBreached, pwnedPasswordMessage } from "@/lib/pwned-password";
import { captureInvitationToken, clearInvitationToken } from "@/lib/invitation-token";
import { HOME_PATH } from "@/lib/landing";

type InvitationContext = Exclude<Awaited<ReturnType<ReturnType<typeof useInvitationActions>["getInvitation"]>>, { error: string }>;

type WelcomeContext = { organizationName: string; role: string; name: string; email: string };

export const MISSING_LINK_MESSAGE =
  "To create an account, open the link from your most recent invitation email. " +
  "If you already have an account, log in or continue with Google instead.";

function invitationNotice(status: InvitationContext["status"] | undefined, acceptedReturn: boolean) {
  switch (status) {
    case "expired":
      return "This invitation has expired. Ask the workspace owner to send a new one.";
    case "canceled":
      return "This invitation was canceled. Ask the workspace owner to send a new one.";
    case "rejected":
      return "This invitation was declined. Ask the workspace owner to send a new one.";
    case "accepted":
      return acceptedReturn ? null : "This invitation has already been used.";
    default:
      return null;
  }
}

export function useInvitationAcceptance() {
  const authActions = useAuthActions();
  const invitationActions = useInvitationActions();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const isOAuthReturn = search.get("oauth") === "1";
  const isAcceptedReturn = search.get("accepted") === "1";
  const acceptedName = search.get("name");
  const oauthError = search.get("error");
  const { data: session, isPending: sessionPending, refetch: refetchSession } = useAppSession();

  const [invitation, setInvitation] = useState<InvitationContext | null>(null);
  const [invitationError, setInvitationError] = useState<string | null>(null);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);

  const [step, setStep] = useState<"form" | "welcome">("form");
  const [welcomeData, setWelcomeData] = useState<WelcomeContext | null>(null);

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // SEC-02: the acceptance secret from the emailed link's `#token=` fragment.
  // Creating a new account from the invitation requires it; the invitation ID
  // in the path is readable by workspace managers and proves nothing.
  const [acceptToken, setAcceptToken] = useState<string | null>(null);

  useEffect(() => {
    if (!AUTH_ENABLED) {
      router.replace(HOME_PATH);
    }
  }, [router]);

  useEffect(() => {
    setAcceptToken(captureInvitationToken(id));
  }, [id]);

  useEffect(() => {
    if (!oauthError) return;
    setError(oauthError);
  }, [oauthError]);

  // Load invitation context once + the auth config to gate the Google
  // button (matches the /signup wizard's same gating — Google is only
  // shown when the server reports it's configured).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [inv, cfg] = await Promise.all([invitationActions.getInvitation(id), authActions.config()]);
        if (cancelled) return;
        if ("error" in inv) {
          setInvitationError(inv.error);
        } else {
          setInvitation(inv);
        }
        setGoogleAuthEnabled(cfg.googleAuthEnabled);
      } catch (err) {
        if (!cancelled) setInvitationError((err as Error).message ?? "Couldn't load invitation");
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  // Reload-after-accept rehydration: if the invitation status is
  // `accepted` AND the live session's email matches the invited email,
  // render the welcome panel instead of the "already used" banner. This
  // is what makes a refresh-on-the-welcome-page idempotent — the user
  // landed here legitimately after accepting, came back later, and
  // shouldn't be told they're locked out.
  useEffect(() => {
    if (step !== "form" || sessionPending) return;
    if (!invitation || invitation.status !== "accepted") return;
    const sessionEmail = session?.user?.email;
    const normalize = (s: string) => s.normalize("NFC").toLowerCase();
    if (sessionEmail && normalize(sessionEmail) !== normalize(invitation.email)) return;
    if (!sessionEmail && !isAcceptedReturn) return;
    const userName = (session?.user as { name?: string | null } | undefined)?.name ?? null;
    const displayName = userName?.trim() || acceptedName?.trim() || sessionEmail || invitation.email;
    setWelcomeData({
      organizationName: invitation.organizationName,
      role: invitation.role,
      name: displayName,
      email: sessionEmail ?? invitation.email,
    });
    setStep("welcome");
    // Accepted (Google callback or an earlier visit): the secret is spent.
    clearInvitationToken(id);
    if (isAcceptedReturn) {
      router.replace(`/accept-invitation/${id}`);
    }
  }, [acceptedName, id, invitation, isAcceptedReturn, router, session?.user?.email, sessionPending, step]);

  // A live session whose email matches a still-pending invitation. This is the
  // exit from the MFA case — the backend refuses to mint a session from the
  // invitation Google callback for a 2FA account, so those users log in
  // normally and come back to this page.
  const sessionEmail = session?.user?.email ?? null;
  const signedInAsInvitee = Boolean(
    invitation &&
    invitation.status === "pending" &&
    sessionEmail &&
    sessionEmail.normalize("NFC").toLowerCase() === invitation.email.normalize("NFC").toLowerCase(),
  );

  // Show the "join with the account you're signed in as" panel instead of the
  // create-a-password form. Covers both the Google return and the plain
  // already-signed-in case; a session whose email does NOT match is still
  // shown the panel so the backend's mismatch message has somewhere to land.
  const showSignedInAccept = Boolean(
    sessionEmail && invitation?.status === "pending" && (isOAuthReturn || signedInAsInvitee),
  );

  /**
   * Joining an org is an affirmative act — it must never happen just because
   * a page was loaded. This used to auto-POST on mount, which made
   * /accept-invitation/<id> a drive-by: anyone who knows your email address
   * can open a workspace, invite you, and get you to open the link. The
   * backend's `/api/accept-invitation/oauth` not only creates the membership,
   * it calls `setActiveOrganization` — so your next upload would land in the
   * attacker's workspace. Note that `?oauth=1` is a plain query param and
   * proves nothing about intent, so gating on it was never sufficient either.
   */
  const acceptWithCurrentSession = async () => {
    if (!sessionEmail) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await invitationActions.acceptInvitationOAuth({ invitationId: id });
      if ("error" in res) {
        setError(res.error);
        return;
      }
      clearInvitationToken(id);
      const userName = (session?.user as { name?: string | null } | undefined)?.name ?? null;
      setWelcomeData({
        organizationName: res.organizationName,
        role: res.role,
        name: userName ?? sessionEmail,
        email: sessionEmail,
      });
      setStep("welcome");
      // Strip the ?oauth=1 marker so a reload doesn't re-render this panel.
      router.replace(`/accept-invitation/${id}`);
    } catch (err) {
      setError((err as Error).message ?? "Couldn't accept invitation");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError("");
    setSubmitting(true);
    try {
      startInvitationGoogleSignIn(id);
    } catch (err) {
      setError((err as Error).message ?? "Couldn't start Google sign-in");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    setError("");
    if (!acceptToken) {
      setError(MISSING_LINK_MESSAGE);
      return;
    }
    // Match signup step 1: require the two password fields to agree
    // before bothering the backend.
    if (password !== confirmPassword) {
      setError("Passwords don't match.");
      return;
    }
    setSubmitting(true);
    const pwned = await checkPasswordBreached(password);
    if (pwned.breached) {
      setError(pwnedPasswordMessage(pwned.count));
      setSubmitting(false);
      return;
    }
    try {
      // Backend's /api/accept-invitation takes a `username` param it uses
      // as both Better Auth's `username` and `name` fields. Better Auth's
      // default username validator is `/^[a-zA-Z0-9_.]+$/` (min 3 chars,
      // max 30), so we sanitize: lowercase, strip whitespace and
      // unsupported punctuation. Falls back to the email's local part
      // (also sanitized) if the name yields nothing usable. The invitee
      // never has to think about "username" as a concept distinct from
      // their typed name.
      const sanitize = (s: string) =>
        s.toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 30);
      const fromName = sanitize(name);
      const fromEmail = sanitize((invitation?.email ?? "").split("@")[0]);
      const username = (fromName.length >= 3 ? fromName : null) ?? (fromEmail.length >= 3 ? fromEmail : null) ?? "user";
      const res = await invitationActions.acceptInvitation({ invitationId: id, token: acceptToken, username, password });
      if ("error" in res) {
        throw new Error(res.error);
      }
      clearInvitationToken(id);
      setWelcomeData({
        organizationName: res.organizationName,
        role: res.role,
        name: name.trim() || username,
        email: invitation?.email ?? "",
      });
      setStep("welcome");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  // The password path's session is minted by /api/accept-invitation, outside
  // Better Auth's client, so the shared useSession() store still holds the
  // anonymous result this page loaded with. Refresh it before the soft
  // navigation, or the shell's guard reads the stale null and bounces to
  // /login (caught by the invitation + organization e2e specs).
  const openWorkspace = async () => {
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
  };

  const notice = invitationNotice(invitation?.status, isAcceptedReturn);

  return { invitation, invitationError, googleAuthEnabled, step, welcomeData, name, setName, password, setPassword, confirmPassword, setConfirmPassword, error, submitting, sessionEmail, showSignedInAccept, acceptWithCurrentSession, handleGoogleSignIn, handleSubmit, openWorkspace, notice, hasAcceptanceToken: Boolean(acceptToken) };
}
