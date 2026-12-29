import { sessionCookieHeaders } from "../middleware/session-cookie";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { Elysia, t } from "elysia";
import { appBaseUrl, isGoogleAuthEnabled } from "../auth";
import type { BetterAuthInvitationAccounts } from "../auth/invitation-account-adapter";
import { INVITATION_ACCEPT_PATH } from "@filestor/shared/invitation-acceptance";
import {
  acceptInvitationWithPassword,
  acceptInvitationWithSession,
  completeGoogleInvitation,
  googleInvitationEligibility,
  getInvitationContext,
  InvitationAcceptanceError,
  type InvitationDeps,
} from "../services/invitation.service";
import { cookieValue } from "../utils/cookies";
import { googleOAuthCallbackUrl } from "../utils/google-oauth";
import { buildSignedFlowCookie, flowCookieName, maybeRateLimitInvitationAccept, sessionClientHeaders, withSecurityHeaders } from "../security";
import { exchangeGoogleAuthorizationCode } from "../services/google-oauth.service";
import { presentInvitationContext } from "./presenters/invitation.presenter";

const INVITATION_GOOGLE_STATE_COOKIE = "filestor_invitation_google_state";

function encodeInvitationGoogleState(state: string, invitationId: string): string {
  return Buffer.from(JSON.stringify({ state, invitationId }), "utf8").toString("base64url");
}

function decodeInvitationGoogleState(value: string | null): { state: string; invitationId: string } | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      state?: unknown;
      invitationId?: unknown;
    };
    if (typeof parsed.state !== "string" || typeof parsed.invitationId !== "string") return null;
    return { state: parsed.state, invitationId: parsed.invitationId };
  } catch {
    return null;
  }
}

function clearInvitationGoogleStateCookie(): string {
  return buildSignedFlowCookie({
    name: INVITATION_GOOGLE_STATE_COOKIE,
    value: "",
    maxAgeSeconds: 0,
  });
}

function invitationRedirect(invitationId: string, params: Record<string, string> = {}, cookies: string[] = []): Response {
  const url = new URL(`/accept-invitation/${encodeURIComponent(invitationId)}`, appBaseUrl());
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return new Response(null, {
    status: 302,
    headers: [
      ["Location", url.toString()],
      ["Set-Cookie", clearInvitationGoogleStateCookie()],
      ...cookies.map((cookie) => ["Set-Cookie", cookie] as [string, string]),
    ],
  });
}

export function isInvitationGoogleCallbackRequest(request: Request): boolean {
  const saved = decodeInvitationGoogleState(cookieValue(request.headers.get("cookie"), flowCookieName(INVITATION_GOOGLE_STATE_COOKIE)));
  if (!saved) return false;
  const callbackState = new URL(request.url).searchParams.get("state");
  return Boolean(callbackState && callbackState === saved.state);
}

/** The text the public invitation page may show for a failed callback: an
 *  `InvitationAcceptanceError`'s own message, otherwise a generic one (the
 *  detail is logged). A losing concurrent first-time callback, for example,
 *  fails on the unique email; that database error must not reach the URL. */
export function invitationCallbackErrorMessage(err: unknown): string {
  if (err instanceof InvitationAcceptanceError) return err.message;
  console.error("invitation google callback failed", { err });
  return "Google sign-in failed. Please try again.";
}

export async function handleInvitationGoogleCallback(deps: InvitationDeps, request: Request): Promise<Response> {
  const saved = decodeInvitationGoogleState(cookieValue(request.headers.get("cookie"), flowCookieName(INVITATION_GOOGLE_STATE_COOKIE)));
  const callbackUrl = new URL(request.url);
  const fallbackInvitationId = saved?.invitationId ?? "";

  if (!saved || callbackUrl.searchParams.get("state") !== saved.state) {
    return invitationRedirect(fallbackInvitationId, { error: "Google sign-in expired. Please try again." });
  }
  const code = callbackUrl.searchParams.get("code");
  if (!code) {
    return invitationRedirect(saved.invitationId, { error: "Google sign-in was canceled. Please try again." });
  }

  try {
    const identity = await exchangeGoogleAuthorizationCode(code, googleOAuthCallbackUrl());
    const result = await completeGoogleInvitation(deps, saved.invitationId, identity);
    return invitationRedirect(saved.invitationId, { accepted: "1", name: result.name }, sessionCookieHeaders(result.session));
  } catch (err) {
    return invitationRedirect(saved.invitationId, { error: invitationCallbackErrorMessage(err) });
  }
}

export function createInvitationRoutes(
  deps: InvitationDeps,
  /** SEC-02 password acceptance's Better Auth adapter, built at the
   *  composition root (`createBetterAuthInvitationAccounts`). */
  invitationAccounts: BetterAuthInvitationAccounts,
) {
  return new Elysia()
    .get(
      "/api/invitation/google/start",
      async ({ query, request, set }) => {
        const rateLimited = maybeRateLimitInvitationAccept(request);
        if (rateLimited) {
          return rateLimited;
        }
        if (!isGoogleAuthEnabled()) {
          return invitationRedirect(query.invitationId, { error: "Google sign-in is not configured." });
        }
        const eligibility = await googleInvitationEligibility(deps, query.invitationId);
        if (eligibility.kind === "missing") {
          set.status = 404;
          return { error: "Invitation not found or already used" };
        }
        if (eligibility.kind === "expired") {
          set.status = 410;
          return { error: "Invitation has expired" };
        }

        const state = crypto.randomUUID();
        const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        authUrl.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
        authUrl.searchParams.set("redirect_uri", googleOAuthCallbackUrl());
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("scope", "openid email profile");
        authUrl.searchParams.set("state", state);
        authUrl.searchParams.set("prompt", "select_account");

        return new Response(null, {
          status: 302,
          headers: {
            Location: authUrl.toString(),
            "Set-Cookie": buildSignedFlowCookie({
              name: INVITATION_GOOGLE_STATE_COOKIE,
              value: encodeURIComponent(encodeInvitationGoogleState(state, query.invitationId)),
              maxAgeSeconds: 600,
            }),
          },
        });
      },
      { ...apiTokenUnavailable,
        query: t.Object({
          invitationId: t.String(),
        }),
      },
    )
    .get(
      "/api/invitation/:id",
      async ({ params, request, set }) => {
        // Defense-in-depth: invitation IDs are 122-bit UUIDs so brute-
        // force is impractical, but rate-limit the GET anyway. Reuses
        // the same bucket the POST acceptance uses (per-IP), which
        // bounds a noisy probe + keeps abuse logs short.
        const rateLimited = maybeRateLimitInvitationAccept(request);
        if (rateLimited) {
          return rateLimited;
        }
        // Public-ish: anyone holding the invitation id (the recipient, or a
        // manager who can list invitations) sees only what the accept form
        // needs to render (workspace name, role, invited email,
        // expiry/status). The id is not an accept capability (SEC-02): the
        // possession-based accept also needs the emailed acceptance secret.
        // No org-level secrets returned.
        const context = await getInvitationContext(deps, params.id);
        if (!context) {
          set.status = 404;
          return { error: "Invitation not found" };
        }
        return presentInvitationContext(context);
      },
      { ...apiTokenUnavailable, params: t.Object({ id: t.String() }) },
    )
    .post(
      INVITATION_ACCEPT_PATH,
      async ({ body, request, set }) => {
        const rateLimited = maybeRateLimitInvitationAccept(request);
        if (rateLimited) {
          return rateLimited;
        }

        // SEC-02: requires the emailed acceptance secret (`token`); the
        // invitation ID alone is not an accept capability.
        const result = await acceptInvitationWithPassword(deps, invitationAccounts.forClient(sessionClientHeaders(request)), {
          invitationId: body.invitationId,
          token: body.token,
          username: body.username,
          password: body.password,
        });
        if (result.kind === "failed") {
          set.status = result.status;
          return result.code ? { error: result.error, code: result.code } : { error: result.error };
        }

        // Include workspace name + role so the frontend welcome screen
        // can render "You've joined <Workspace> as a <role>" without a
        // second round-trip.
        const response = new Response(
          JSON.stringify({ ok: true, organizationName: result.organizationName, role: result.role }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
        // Forward every Set-Cookie collected from the chained sign-up,
        // sign-in, accept-invitation, and set-active-org calls so the
        // browser ends up authenticated (the welcome panel's Open Explorer
        // would otherwise bounce to /login).
        for (const cookie of result.session.setCookieHeaders()) {
          response.headers.append("Set-Cookie", cookie);
        }
        return withSecurityHeaders(response);
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          invitationId: t.String(),
          // SEC-02: the acceptance secret from the emailed link
          // (`InvitationAcceptRequest.token`). Unvalidated here so a
          // missing, non-string or oversized value gets the same 403
          // INVITATION_LINK_INVALID as a wrong one; the service checks it.
          token: t.Optional(t.Unknown()),
          username: t.String(),
          password: t.String(),
        }),
      }
    )
    .post(
      "/api/accept-invitation/oauth",
      async ({ body, request, set }) => {
        const rateLimited = maybeRateLimitInvitationAccept(request);
        if (rateLimited) return rateLimited;
        const session = invitationAccounts.fromSession(request.headers);
        const result = await acceptInvitationWithSession(deps, session, body.invitationId);
        if (result.kind === "failed") {
          set.status = result.status;
          return { error: result.error };
        }
        const response = new Response(
          JSON.stringify({ ok: true, organizationName: result.organizationName, role: result.role }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
        for (const cookie of session.setCookieHeaders()) {
          response.headers.append("Set-Cookie", cookie);
        }
        return withSecurityHeaders(response);
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          invitationId: t.String(),
        }),
      },
    );
}
