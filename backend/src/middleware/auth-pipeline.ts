import type { ApiTokenManagementHttp } from "./api-token-management-adapter";
import { API_TOKEN_REAUTH_HEADER, apiTokenHttpError } from "./api-token-management-http";
import { ApiTokenIntentError } from "../services/api-token-intent.service";
import { apiTokenUnavailable } from "./api-token-boundary";
import {
  canonicalCallbackRequest,
  GOOGLE_CALLBACK_PATH,
  GOOGLE_RELAYED_CALLBACK_PATH,
  relayCallback,
} from "./oauth-callback-relay";
// The /api/auth/* request pipeline, extracted from index.ts.
//
// Mount order is load-bearing and preserved here verbatim:
//
//   1. invite-member plan gate — runs BEFORE the catch-all so a denied
//      plan never reaches Better Auth's invitation handler
//   2. sign-up/email token gate — validate (not burn) → forward →
//      burn-on-success, so a Better Auth failure leaves the token usable
//   3. callback/google dispatch — invitation vs signup vs plain auth; with a
//      separate auth host, a backend-host callback is first relayed once to
//      APP_URL so it returns with the host-only cookies (FIX-85)
//   4. /api/auth/* catch-all — invitation callbacks that arrive through
//      a different path still reach the invitation handler
//
// Everything route-owned is injected — the callback handlers and their
// predicates take a Request, read cookies, and return redirect
// Responses, so they CANNOT move into services (services never touch
// request/set). index.ts wires the real symbols; tests can substitute.
import type { AnyElysia } from "elysia";
import type { Auth } from "../auth";
import type { InvitationPlan } from "../services/organization-plan.service";
import { maybeDenyInviteForPlan } from "./plan-gate";
import {
  handleTokenGatedEmailSignup,
  type AuthRequestHandler,
} from "./signup-email-handler";
import type { SignupDeps } from "../services/signup-ports";

export interface AuthPipelineDeps {
  auth: Auth;
  apiTokenManagement?: ApiTokenManagementHttp;
  /** Signup-slice repository bundle — the sign-up/email token gate
   *  peeks/burns through it, and the Google-callback handlers are
   *  closures already bound to it. */
  signupDeps: SignupDeps;
  handleAuth: AuthRequestHandler;
  isInvitationGoogleCallbackRequest: (request: Request) => boolean;
  handleInvitationGoogleCallback: (request: Request) => Promise<Response>;
  isSignupGoogleCallbackRequest: (request: Request) => boolean;
  handleSignupGoogleCallback: (request: Request) => Promise<Response>;
  getOrgPlan: (orgId: string) => Promise<InvitationPlan>;
  /** APP_URL's origin when the auth host differs (`callbackRelayOrigin`):
   *  Google's backend-host callback is relayed there (FIX-85). */
  callbackRelayOrigin?: string | null;
  /** Members + unexpired pending invitations — the team-plan seat cap counts both. */
  countOrgSeats: (orgId: string) => Promise<number>;
}

export function mountAuthPipeline<A extends AnyElysia>(
  app: A,
  deps: AuthPipelineDeps,
) {
  const {
    auth,
    signupDeps,
    handleAuth,
    isInvitationGoogleCallbackRequest,
    handleInvitationGoogleCallback,
    isSignupGoogleCallbackRequest,
    handleSignupGoogleCallback,
    getOrgPlan,
    countOrgSeats,
  } = deps;

  const admission = (request: Request) => deps.apiTokenManagement
    ? deps.apiTokenManagement.dispatchAuth(request)
    : Promise.resolve(request.headers.has(API_TOKEN_REAUTH_HEADER) ? apiTokenHttpError(new ApiTokenIntentError()) : null);
  const googleCallback = async (request: Request) => {
    const bound = await admission(request); if (bound) return bound;
    if (isInvitationGoogleCallbackRequest(request)) {
      return handleInvitationGoogleCallback(request);
    }
    if (isSignupGoogleCallbackRequest(request)) {
      return handleSignupGoogleCallback(request);
    }
    return handleAuth(request);
  };
  const relayOrigin = deps.callbackRelayOrigin ?? null;
  return app
    .all("/api/auth/organization/invite-member", async ({ request, set }) => {
      const bound = await admission(request); if (bound) return bound;
      const denied = await maybeDenyInviteForPlan(auth, request, getOrgPlan, countOrgSeats);
      if (denied) {
        set.status = denied.status;
        return denied.body;
      }
      return handleAuth(request);
    }, apiTokenUnavailable)
    .all("/api/auth/sign-up/email", async ({ request, set }) => {
      const bound = await admission(request); if (bound) return bound;
      return handleTokenGatedEmailSignup(signupDeps, request, set, handleAuth);
    }, apiTokenUnavailable)
    .all(GOOGLE_CALLBACK_PATH, ({ request }) => relayOrigin && request.method === "GET"
      ? relayCallback(request, relayOrigin, GOOGLE_RELAYED_CALLBACK_PATH)
      : googleCallback(request), apiTokenUnavailable)
    // The relayed hop, back through APP_URL's /api proxy with the cookies.
    // It never relays again.
    .get(GOOGLE_RELAYED_CALLBACK_PATH, ({ request }) => googleCallback(canonicalCallbackRequest(request, GOOGLE_CALLBACK_PATH)), apiTokenUnavailable)
    .all("/api/auth/*", async ({ request }) => {
      const bound = await admission(request); if (bound) return bound;
      if (
        new URL(request.url).pathname === "/api/auth/callback/google" &&
        isInvitationGoogleCallbackRequest(request)
      ) {
        return handleInvitationGoogleCallback(request);
      }
      return handleAuth(request);
    }, apiTokenUnavailable);
}
