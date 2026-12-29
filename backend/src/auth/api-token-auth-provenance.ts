import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getOAuthState, getSessionFromCtx, isAPIError, signInEmail, signInSocial, callbackOAuth } from "better-auth/api";
import { verifyGoogleIdToken } from "better-auth/social-providers";
import type { ApiTokenAttemptExpectation, ApiTokenFirstFactor, ApiTokenIntentExpectation } from "../services/api-token-intent-ports";
import type { AuthProvenanceSelection, AuthProvenanceTicket } from "../services/api-token-auth-provenance-ports";
import type { ApiTokenAuthProvenanceService } from "../services/api-token-auth-provenance.service";

const denied = () => new APIError("UNAUTHORIZED", { code: "REAUTH_REQUIRED", message: "API token reauthentication required" });
type Handler = (request: Request) => Promise<Response>;
type Mode = "first" | "google" | "mfa";
type Endpoint = NonNullable<BetterAuthPlugin["endpoints"]>[string];
type Middleware = NonNullable<BetterAuthOptions["hooks"]>["after"];
type OutcomeContext = { returned?: unknown; responseHeaders?: Headers };
// Pinned Better Call 1.3.7 public protocol symbol; no extra dependency/install.
const errorHeaders = Symbol.for("better-call:api-error-headers");
const admittedPaths = new Set(["/sign-in/email", "/sign-in/social", "/sign-in/username", "/callback/:id", "/two-factor/verify-totp", "/two-factor/verify-backup-code"]);
function copyWith<T extends object>(original: T, replacements: Partial<T>): T {
  return Object.create(Object.getPrototypeOf(original), {
    ...Object.getOwnPropertyDescriptors(original), ...Object.getOwnPropertyDescriptors(replacements),
  });
}
function preserveFunction<T extends Function>(original: T, wrapped: T): T {
  Object.setPrototypeOf(wrapped, Object.getPrototypeOf(original));
  return Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(original));
}
interface Frame {
  mode: Mode; request: Request; correlation: string; expected: ApiTokenAttemptExpectation;
  ticket?: AuthProvenanceTicket; entered: boolean; ended: boolean;
  createdSession?: { id: string; userId: string }; createdToken?: string; deletedSession?: string;
  challengeHash?: string; consumedHash?: string; consumedUser?: string;
  newSessionId?: string; firstUserId?: string;
  googleValidated: boolean; nonce?: string; outcomeRejected?: boolean;
  endpointObserved?: boolean; hooksObserved?: boolean; endpointStatus?: number;
}

/** D/3 protocol bridge, deliberately NOT registered in createAuth or mounted
 * on any route. D/4 must inspect the returned final response/cookies + primary
 * session and restore the bound org; D/5 owns admission/rate/origin policy.
 * ALS only carries the current invocation; every cross-request claim is DB CAS.
 */
export class ApiTokenAuthProvenanceAdapter {
  readonly #frames = new AsyncLocalStorage<Frame>();
  constructor(private readonly service: ApiTokenAuthProvenanceService,
    private readonly urls: { review: string; mfa: string }) {
    const review = new URL(urls.review), mfa = new URL(urls.mfa);
    if (review.origin !== mfa.origin || review.username || review.password || mfa.username || mfa.password) throw new Error("Fixed same-origin auth destinations required");
  }

  /** Must run before betterAuth construction. Copies endpoint maps/descriptors;
   * no init-time replacement, shared mutation, new endpoint path, or middleware
   * bypass. The resolver also permits a new adapter instance between requests. */
  static configure(options: BetterAuthOptions, current: () => ApiTokenAuthProvenanceAdapter | undefined): BetterAuthOptions {
    if (options.plugins?.some(plugin => plugin.id === "api-token-auth-provenance")) throw new Error("Configure provenance once before auth construction");
    const wrap = (endpoint: Endpoint): Endpoint => preserveFunction(endpoint, (async (...args) => {
      const adapter = current();
      return adapter ? adapter.endpoint(endpoint, args) : endpoint(...args);
    }) as Endpoint);
    const core = { signInEmail: signInEmail(), signInSocial: signInSocial(), callbackOAuth };
    const overridden = new Set(options.plugins?.flatMap(plugin => Object.keys(plugin.endpoints ?? {})) ?? []);
    const endpoints = Object.fromEntries(Object.entries(core).filter(([key]) => !overridden.has(key)).map(([key, endpoint]) => [key, wrap(endpoint)]));
    const plugins = (options.plugins ?? []).map(plugin => copyWith(plugin,
      plugin.endpoints ? { endpoints: copyWith(plugin.endpoints, Object.fromEntries(Object.entries(plugin.endpoints).map(([key, endpoint]) =>
        [key, admittedPaths.has(endpoint.path ?? "") ? wrap(endpoint) : endpoint]))) } : {}));
    const plugin: BetterAuthPlugin = { id: "api-token-auth-provenance", endpoints,
      onRequest: async (request, ctx) => current()?.plugin.onRequest?.(request, ctx),
      hooks: {
        before: [{ matcher: ctx => current()?.plugin.hooks!.before![0]!.matcher(ctx) ?? false,
          handler: ((...args) => current()!.plugin.hooks!.before![0]!.handler(...args)) as NonNullable<Middleware> }],
        after: [{ matcher: ctx => current()?.plugin.hooks!.after![0]!.matcher(ctx) ?? false,
          handler: ((...args) => current()!.plugin.hooks!.after![0]!.handler(...args)) as NonNullable<Middleware> }],
      },
    };
    return copyWith(options, { plugins: [...plugins, plugin] });
  }

  readonly plugin: BetterAuthPlugin = {
    id: "api-token-auth-provenance",
    onRequest: async (request, ctx) => {
      const frame = this.#frames.getStore();
      if (!frame) return;
      if (request !== frame.request || frame.entered || frame.ended || frame.hooksObserved
        || ctx.options.plugins?.some(plugin => plugin.onResponse)) throw denied();
      frame.hooksObserved = true;
      // auth/base copies ctx for every HTTP call. Clone options, plugin/hook
      // descriptors too, before getHooks captures them for this dispatch.
      const wrap = (handler: NonNullable<Middleware>): NonNullable<Middleware> => preserveFunction(handler, (async input => {
        const context = (input as unknown as { context: OutcomeContext }).context;
        try {
          const result = await handler(input);
          this.observeHook(frame, context, result);
          return result;
        } catch (error) {
          if (isAPIError(error)) {
            try { this.observeHook(frame, context, { response: error, headers: this.apiErrorHeaders(error) }); }
            catch { frame.outcomeRejected = true; }
          }
          throw error;
        }
      }) as NonNullable<Middleware>);
      ctx.options = copyWith(ctx.options, {
        ...(ctx.options.hooks ? { hooks: copyWith(ctx.options.hooks,
          ctx.options.hooks.after ? { after: wrap(ctx.options.hooks.after) } : {}) } : {}),
        plugins: ctx.options.plugins?.map(plugin => copyWith(plugin, plugin.hooks ? { hooks: copyWith(plugin.hooks, {
          after: plugin.hooks.after?.map(hook => copyWith(hook, { handler: wrap(hook.handler) })),
        }) } : {})),
      });
    },
    hooks: {
      before: [{ matcher: () => !!this.#frames.getStore(), handler: createAuthMiddleware(async ctx => {
        const frame = this.#frames.getStore()!;
        if (!frame.hooksObserved || frame.entered || frame.ended || ctx.request !== frame.request) throw denied();
        frame.entered = true;
        // Upstream StateError.details contains raw OAuth state. Redact only
        // this bound dispatch's logger before any provider/state processing.
        const logger = ctx.context.logger;
        ctx.context.logger = { level: logger.level, error: () => logger.error("API-token reauthentication failed"),
          warn: () => logger.warn("API-token reauthentication warning"), info: () => {}, debug: () => {}, success: () => {} };
        // Dispatch assigns returned for the endpoint and every later hook.
        // Observe every assignment so a later hook cannot erase an earlier
        // error/foreign redirect by replacing it with an apparent success.
        let returned: unknown = ctx.context.returned;
        Object.defineProperty(ctx.context, "returned", { configurable: true, enumerable: true,
          get: () => returned,
          set: (value: unknown) => {
            returned = value;
            if (this.refusedOutcome(frame, value)) frame.outcomeRejected = true;
          },
        });
        const factor = frame.ticket?.firstFactor;
        // Bound first-factor HTTP contracts use JSON initiation only. Ordinary
        // auth still supports its original optional Location behavior.
        if (frame.mode === "first" && factor !== "google" && ctx.body) delete ctx.body.callbackURL;
        const expectedPath = frame.mode === "google" ? "/callback/:id" : frame.mode === "mfa" ? null : factor === "google" ? "/sign-in/social" : `/sign-in/${factor}`;
        if ((expectedPath && ctx.path !== expectedPath) || (frame.mode === "google" && (ctx.params?.id !== "google" || ctx.method !== "GET"))
          || (frame.mode !== "google" && ctx.method !== "POST") || ctx.context.options.secondaryStorage || ctx.context.oauthConfig.skipStateCookieCheck) throw denied();
        // Clone only this dispatch's adapters/providers. Never modify a shared
        // provider, global options, original Request or another request's cookie.
        const base = ctx.context.internalAdapter;
        const originalDelete = base.deleteSession.bind(base);
        ctx.context.internalAdapter = { ...base,
          createSession: async (...args) => {
            if (args[0] !== frame.expected.userId || frame.createdSession || (frame.mode === "mfa" && !frame.consumedHash)) throw denied();
            const session = await base.createSession(...args);
            if (session) { frame.createdSession = { id: session.id, userId: session.userId }; frame.createdToken = session.token; frame.firstUserId = session.userId; }
            return session;
          },
          deleteSession: async token => {
            // Built-in MFA clears only after awaiting deletion. Clear before
            // that await too, so an APIError cannot leak stale context onward.
            if (frame.createdToken === token) {
              frame.deletedSession = frame.createdSession?.id;
              ctx.context.setNewSession(null);
            }
            return originalDelete(token);
          },
          createVerificationValue: async (...args) => {
            const value = await base.createVerificationValue(...args);
            const input = args[0];
            if (/^2fa-[A-Za-z0-9_-]{20}$/.test(input.identifier)) {
              if (frame.mode === "mfa" || !frame.createdSession || frame.challengeHash || input.value !== frame.expected.userId
                || !value || value.identifier !== input.identifier || value.value !== input.value) throw denied();
              frame.challengeHash = this.service.digest.hash("challenge", input.identifier);
            }
            return value;
          },
          consumeVerificationValue: async identifier => {
            const value = await base.consumeVerificationValue(identifier);
            if (frame.mode === "mfa" && this.service.digest.hash("challenge", identifier) === frame.challengeHash && value) {
              if (frame.consumedHash || value.value !== frame.expected.userId || value.expiresAt <= new Date()) throw denied();
              frame.consumedHash = frame.challengeHash; frame.consumedUser = value.value;
            }
            return value;
          },
        };
        if (frame.mode === "mfa") {
          if (!["/two-factor/verify-totp", "/two-factor/verify-backup-code"].includes(ctx.path ?? "")
            || ctx.body?.trustDevice || ctx.body?.disableSession || await getSessionFromCtx(ctx)) throw denied();
          const cookie = ctx.context.createAuthCookie("two_factor");
          this.assertSingleCookie(ctx.headers, cookie.name);
          const challenge = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
          if (!challenge) throw denied();
          frame.challengeHash = this.service.digest.hash("challenge", challenge);
          frame.ticket = await this.safe(() => this.service.claimMfa(frame.expected, frame.correlation, frame.challengeHash!));
          return;
        }
        // Reauthentication must challenge even on remembered devices. This
        // edits only the copied incoming headers, not the browser's trust cookie.
        const trust = ctx.context.createAuthCookie("trust_device").name;
        const pairs = (ctx.headers?.get("cookie") ?? "").split(";").filter(pair => pair.split("=", 1)[0]!.trim() !== trust);
        ctx.headers?.set("cookie", pairs.join(";"));
        if (factor === "google" || frame.mode === "google") {
          if (frame.mode === "first") {
            if (ctx.body?.provider !== "google" || ctx.body?.idToken !== undefined || ctx.body?.requestSignUp
              || ctx.body?.scopes !== undefined || ctx.body?.additionalData !== undefined || ctx.body?.newUserCallbackURL !== undefined) throw denied();
            frame.nonce = randomBytes(32).toString("base64url");
            ctx.body.disableRedirect = true;
            ctx.body.callbackURL = this.urls.review;
            ctx.body.errorCallbackURL = this.urls.review;
            ctx.body.additionalData = { filestorNonce: frame.nonce };
          }
          const providers = await Promise.resolve(ctx.context.socialProviders);
          ctx.context.socialProviders = providers.map(provider => {
            if (provider.id !== "google") return provider;
            return { ...provider,
              getUserInfo: async tokens => {
                if (!frame.googleValidated) throw denied();
                const info = await provider.getUserInfo(tokens);
                // Better Auth 1.7 no longer returns the provider identity as
                // user.id: the callback keys the account on the provider's
                // accountSubject over the raw profile (Google: the ID token's
                // sub). Bind the same subject it will key the account on.
                const subject = info?.user ? await provider.accountSubject({ tokens, profile: info.data }) : undefined;
                if (subject === undefined || subject === null || String(subject).trim() === ""
                  || this.service.digest.hash("identity", String(subject)) !== frame.ticket!.provenance.googleIdentityHash) throw denied();
                return info;
              },
              createAuthorizationURL: async input => {
                if (frame.mode !== "first" || !frame.nonce || !input.codeVerifier || !input.state) throw denied();
                const url = await provider.createAuthorizationURL(input);
                url.searchParams.set("nonce", frame.nonce);
                frame.ticket = await this.safe(() => this.service.bindOAuth(frame.ticket!, frame.correlation, {
                  state: this.service.digest.hash("state", input.state), nonce: this.service.digest.hash("nonce", frame.nonce!),
                  pkce: this.service.digest.hash("pkce", input.codeVerifier!),
                }));
                return url;
              },
              validateAuthorizationCode: async input => {
                const state = await getOAuthState();
                const nonce = state?.filestorNonce;
                if (frame.mode !== "google" || !state || state.link || state.requestSignUp || state.callbackURL !== this.urls.review
                  || state.newUserURL || typeof nonce !== "string" || !input.codeVerifier
                  || this.service.digest.hash("nonce", nonce) !== frame.ticket!.provenance.oauthNonceHash
                  || this.service.digest.hash("pkce", input.codeVerifier) !== frame.ticket!.provenance.oauthPkceHash) throw denied();
                const tokens = await provider.validateAuthorizationCode(input);
                const audience = provider.options?.clientId;
                if (!tokens?.idToken || !(typeof audience === "string" || (Array.isArray(audience) && audience.every(value => typeof value === "string")))) throw denied();
                // Public pinned verifier, not an overridable verifyIdToken
                // callback: checks JWKS signature, issuer, audience, age, nonce.
                const claims = await verifyGoogleIdToken({ token: tokens.idToken, audience, nonce });
                if (!claims || !claims.sub || this.service.digest.hash("identity", claims.sub) !== frame.ticket!.provenance.googleIdentityHash) throw denied();
                frame.googleValidated = true;
                return tokens;
              },
            };
          });
        }
      }) }],
      after: [{ matcher: () => !!this.#frames.getStore(), handler: createAuthMiddleware(async ctx => {
        const frame = this.#frames.getStore()!;
        // Observation only; never transition an attempt in an after-hook.
        frame.newSessionId = ctx.context.newSession?.session.id;
      }) }],
    },
  };

  async firstFactor(expected: ApiTokenIntentExpectation, factor: ApiTokenFirstFactor, correlation: string, request: Request, handler: Handler, selection: AuthProvenanceSelection = {}) {
    if (this.#frames.getStore()) throw denied();
    const ticket = await this.safe(() => this.service.start(expected, factor, correlation, selection));
    return this.dispatch({ mode: "first", request, correlation, expected: ticket.expected, ticket, entered: false, ended: false, googleValidated: false }, handler);
  }
  async googleCallback(expected: ApiTokenAttemptExpectation, correlation: string, request: Request, handler: Handler) {
    if (this.#frames.getStore()) throw denied();
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/api/auth/callback/google" || url.searchParams.getAll("state").length !== 1) throw denied();
    const state = url.searchParams.get("state");
    if (!state) throw denied();
    const ticket = await this.safe(() => this.service.claimGoogle(expected, correlation, this.service.digest.hash("state", state)));
    return this.dispatch({ mode: "google", request, correlation, expected, ticket, entered: false, ended: false, googleValidated: false }, handler);
  }
  async mfa(expected: ApiTokenAttemptExpectation, correlation: string, request: Request, handler: Handler) {
    if (this.#frames.getStore()) throw denied();
    return this.dispatch({ mode: "mfa", request, correlation, expected, entered: false, ended: false, googleValidated: false }, handler);
  }
  private async dispatch(frame: Frame, handler: Handler): Promise<{ response: Response; ticket: AuthProvenanceTicket }> {
    return this.#frames.run(frame, async () => {
      try {
        const response = await handler(frame.request);
        if (!frame.entered || !frame.endpointObserved || !frame.ticket || frame.outcomeRejected) throw denied();
        const ticket = frame.ticket;
        if (frame.mode === "first" && ticket.firstFactor === "google") {
          if (response.status !== 200 || response.headers.has("location") || ticket.provenance.phase !== "oauth_ready" || frame.createdSession) throw denied();
          return { response, ticket };
        }
        const redirect = response.status === 302 && response.headers.get("location") === (ticket.mfaRequired && frame.mode !== "mfa" ? this.urls.mfa : this.urls.review);
        if ((frame.mode === "google" ? !redirect || !frame.googleValidated : response.status !== 200) || !frame.createdSession) throw denied();
        if (frame.mode === "mfa") {
          if (!frame.consumedHash || frame.consumedUser !== frame.expected.userId || frame.deletedSession || frame.newSessionId !== frame.createdSession.id) throw denied();
          const method = new URL(frame.request.url).pathname.endsWith("/verify-totp") ? "totp" : "backup";
          return { response, ticket: await this.safe(() => this.service.factorConsumed(ticket, frame.correlation, { userId: frame.consumedUser!,
            challengeHash: frame.consumedHash!, candidateSessionId: frame.createdSession!.id, method })) };
        }
        if (ticket.mfaRequired ? !frame.challengeHash || frame.newSessionId || frame.deletedSession !== frame.createdSession.id
          : !!frame.challengeHash || !!frame.deletedSession || frame.newSessionId !== frame.createdSession.id) throw denied();
        return { response, ticket: await this.safe(() => this.service.firstFactor(ticket, frame.correlation, { userId: frame.createdSession!.userId,
          challengeHash: frame.challengeHash ?? null, candidateSessionId: ticket.mfaRequired ? null : frame.createdSession!.id })) };
      } finally { frame.ended = true; frame.nonce = undefined; frame.createdToken = undefined; }
    });
  }
  private async endpoint(endpoint: Endpoint, args: Parameters<Endpoint>) {
    const frame = this.#frames.getStore();
    if (!frame) return endpoint(...args);
    if (!frame.entered || frame.ended || frame.endpointObserved || args[0]?.request !== frame.request) throw denied();
    frame.endpointObserved = true;
    try {
      const result = await endpoint(...args);
      if (result instanceof Response) this.observeOutcome(frame, result, undefined);
      else {
        if (result.status !== undefined && (typeof result.status !== "number" || !Number.isInteger(result.status) || result.status < 200 || result.status > 599)) frame.outcomeRejected = true;
        frame.endpointStatus = result.status;
        this.observeOutcome(frame, result.response, result.headers);
      }
      return result;
    } catch (error) {
      if (isAPIError(error)) {
        frame.endpointStatus = error.statusCode;
        try { this.observeOutcome(frame, error, this.apiErrorHeaders(error)); }
        catch { frame.outcomeRejected = true; }
      }
      throw error;
    }
  }
  private mergeHeaders(base: HeadersInit | undefined, added: HeadersInit | undefined): Headers {
    const headers = new Headers(base);
    new Headers(added).forEach((value, key) => {
      if (key === "set-cookie") headers.append(key, value);
      else headers.set(key, value);
    });
    return headers;
  }
  private apiErrorHeaders(error: APIError): Headers {
    const accumulated = (error as unknown as Record<symbol, Headers | undefined>)[errorHeaders];
    return this.mergeHeaders(accumulated, error.headers === accumulated ? undefined : error.headers);
  }
  private observeHook(frame: Frame, context: OutcomeContext, result: unknown) {
    // Match dispatch's replace/append merge and its undefined-body retention.
    // Observe only completed hook results, not temporary setHeader operations.
    // A later hook clearing/replacing the accumulator cannot undo this decision.
    try {
      if (!result || typeof result !== "object") { frame.outcomeRejected = true; return; }
      const completed = result as { response?: unknown; headers?: Headers };
      this.observeOutcome(frame, completed.response === undefined ? context.returned : completed.response,
        this.mergeHeaders(context.responseHeaders, completed.headers));
    } catch { frame.outcomeRejected = true; }
  }
  private observeOutcome(frame: Frame, response: unknown, accumulated: HeadersInit | undefined) {
    try {
      if (this.refusedOutcome(frame, response)) { frame.outcomeRejected = true; return; }
      let status: unknown = frame.endpointStatus ?? 200;
      let headers = new Headers(accumulated);
      if (response instanceof Response) {
        status = response.status;
        headers = this.mergeHeaders(response.headers, accumulated);
      } else if (response && typeof response === "object" && "_flag" in response && response._flag === "json") {
        const tagged = response as { status?: number; headers?: HeadersInit; routerResponse?: Response | ResponseInit };
        if (tagged.routerResponse instanceof Response) {
          // Pinned toResponse returns this native response immediately, without
          // applying any accumulator or tagged header/status override.
          status = tagged.routerResponse.status; headers = tagged.routerResponse.headers;
        } else {
          status = tagged.status ?? frame.endpointStatus ?? tagged.routerResponse?.status ?? 200;
          headers = this.mergeHeaders(this.mergeHeaders(tagged.routerResponse?.headers, tagged.headers), accumulated);
        }
      } else if (isAPIError(response)) status = frame.endpointStatus ?? response.statusCode;
      if (!this.allowedOutcome(frame, status, headers)) frame.outcomeRejected = true;
    } catch { frame.outcomeRejected = true; }
  }
  /** Pinned Better Call to-response supports APIError, native Response, and
   * tagged JSON with Response/ResponseInit metadata. Inspect only those outcome
   * forms, never arbitrary success-body fields, payload bytes or cookie values.
   * A later assignment can add rejection but can never erase it. */
  private refusedOutcome(frame: Frame, value: unknown): boolean {
    try {
      if (value instanceof Response) return !this.allowedOutcome(frame, value.status, value.headers);
      if (isAPIError(value)) return !this.allowedOutcome(frame, value.statusCode, value.headers, true);
      if (!value || typeof value !== "object" || !("_flag" in value) || value._flag !== "json") return false;
      const tagged = value as { status?: unknown; headers?: unknown; routerResponse?: unknown };
      const metadataRefuses = (metadata: { status?: unknown; headers?: unknown }) => {
        const headers = new Headers(metadata.headers as HeadersInit | undefined);
        if (metadata.status === undefined && !headers.has("location")) return false;
        // Location without an explicit status is outcome-bearing on the pinned
        // callback's inherited 302. Missing/ambiguous redirect metadata denies.
        const status = metadata.status === undefined ? (frame.mode === "google" ? 302 : 200) : metadata.status;
        return !this.allowedOutcome(frame, status, headers);
      };
      if (metadataRefuses(tagged)) return true;
      const nested = tagged.routerResponse;
      if (nested === undefined || nested === null) return false;
      if (nested instanceof Response) return !this.allowedOutcome(frame, nested.status, nested.headers);
      if (typeof nested !== "object" || Array.isArray(nested)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(nested))) return true;
      return metadataRefuses(nested);
    } catch {
      // Invalid headers/status/getters are not auth proof. Do not log the
      // malformed value: Location and cookie metadata can contain secrets.
      return true;
    }
  }
  private allowedOutcome(frame: Frame, status: unknown, source: unknown, apiError = false): boolean {
    if (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 599) return false;
    const headers = new Headers(source as HeadersInit | undefined);
    const location = headers.get("location");
    if (status < 300) return !apiError && location === null;
    return frame.mode === "google" && status === 302
      && ((location === this.urls.review && !frame.challengeHash)
        || (location === this.urls.mfa && !!frame.challengeHash && frame.deletedSession === frame.createdSession?.id));
  }
  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch { throw denied(); }
  }
  private assertSingleCookie(headers: Headers | undefined, name: string) {
    const count = (headers?.get("cookie") ?? "").split(";").filter(pair => pair.split("=", 1)[0]!.trim() === name).length;
    if (count !== 1) throw denied();
  }
}
