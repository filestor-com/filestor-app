import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import type { ApiTokenAuthProvenanceAdapter } from "./api-token-auth-provenance";
import type { AuthProvenanceSelection, AuthProvenanceTicket } from "../services/api-token-auth-provenance-ports";
import type { ApiTokenAttemptExpectation, ApiTokenFirstFactor, ApiTokenIntentExpectation } from "../services/api-token-intent-ports";
import type { ApiTokenIssuanceService } from "../services/api-token-issuance.service";
import type { ApiTokenValidatedCompletion } from "../services/api-token-issuance-ports";

const denied = () => new APIError("UNAUTHORIZED", { code: "REAUTH_REQUIRED", message: "API token reauthentication required" });
type Handler = (request: Request) => Promise<Response>;
type AuthContext = { secret: string; authCookies: { sessionToken: { name: string; attributes: { path?: string; domain?: string; secure?: boolean; httpOnly?: boolean; sameSite?: string | boolean } }; dontRememberToken: { name: string } }; options: { secondaryStorage?: unknown; session?: { cookieCache?: { enabled?: boolean } } } };
type Endpoint = NonNullable<BetterAuthPlugin["endpoints"]>[string];
type Middleware = NonNullable<BetterAuthOptions["hooks"]>["after"];
type OutcomeContext = { returned?: unknown; responseHeaders?: Headers };
type HookResult = { response?: unknown; headers?: Headers } | undefined;
const errorHeaders = Symbol.for("better-call:api-error-headers");
function preserveFunction<T extends Function>(original: T, wrapped: T): T {
  Object.setPrototypeOf(wrapped, Object.getPrototypeOf(original));
  return Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(original));
}
interface RestorationFrame { request: Request; entered: boolean; rejected: boolean; hooksObserved?: boolean; endpointObserved?: boolean; endpointStatus?: number; }
export interface ApiTokenCompletionResult { response: Response; ticket: AuthProvenanceTicket; proof: ApiTokenValidatedCompletion | null; }

/** Unwired facade. It owns the exact D/3 dispatch, validates its final signed
 * cookie and response, then restores the immutable org through the supported
 * endpoint OUTSIDE locks. Restore newSession/context can never supply proof. */
export class ApiTokenIssuanceCompletionAdapter {
  readonly #restoration = new AsyncLocalStorage<RestorationFrame>();
  constructor(private readonly provenance: ApiTokenAuthProvenanceAdapter, private readonly issuance: ApiTokenIssuanceService,
    private readonly auth: { handler: Handler; $context: Promise<AuthContext> },
    private readonly urls: { authOrigin: string; review: string }) {
    const origin = new URL(urls.authOrigin), review = new URL(urls.review);
    if (origin.origin !== urls.authOrigin || review.username || review.password || origin.username || origin.password) throw new Error("Fixed auth destinations required");
    this.urls = Object.freeze({ ...urls });
    this.auth = Object.freeze({ handler: auth.handler, $context: auth.$context });
  }
  /** Explicit pre-construction composition, not plugin init or endpoint-map
   * mutation after Better Auth has captured auth.api. No new endpoint is added. */
  static configure(options: BetterAuthOptions, current: () => ApiTokenIssuanceCompletionAdapter | undefined): BetterAuthOptions {
    if (options.plugins?.some(plugin => plugin.id === "api-token-issuance-completion")) throw new Error("Configure completion once before auth construction");
    let endpoints = 0;
    const plugins = (options.plugins ?? []).map(plugin => ({ ...plugin,
      ...(plugin.endpoints ? { endpoints: Object.fromEntries(Object.entries(plugin.endpoints).map(([key, endpoint]) => {
        if (endpoint.path !== "/organization/set-active") return [key, endpoint];
        if (key !== "setActiveOrganization" || endpoint.options.method !== "POST") throw new Error("Supported organization endpoint required");
        endpoints++;
        return [key, preserveFunction(endpoint, (async (...args) => {
          const adapter = current(); return adapter ? adapter.endpoint(endpoint, args) : endpoint(...args);
        }) as Endpoint)];
      })) } : {}),
    }));
    if (endpoints !== 1) throw new Error("One supported organization endpoint required");
    const plugin: BetterAuthPlugin = { id: "api-token-issuance-completion",
      onRequest: async (request, ctx) => current()?.plugin.onRequest?.(request, ctx),
      hooks: { before: [{ matcher: ctx => current()?.plugin.hooks!.before![0]!.matcher(ctx) ?? false,
        handler: ((...args) => current()!.plugin.hooks!.before![0]!.handler(...args)) as NonNullable<Middleware> }] },
    };
    return { ...options, plugins: [...plugins, plugin] };
  }

  readonly plugin: BetterAuthPlugin = { id: "api-token-issuance-completion",
    onRequest: async (request, ctx) => {
      const frame = this.#restoration.getStore();
      if (!frame) return;
      if (request !== frame.request || frame.entered || frame.hooksObserved || ctx.options.plugins?.some(plugin => plugin.onResponse)) throw denied();
      frame.hooksObserved = true;
      const wrap = (handler: NonNullable<Middleware>): NonNullable<Middleware> => preserveFunction(handler, (async input => {
        try {
          const result = await handler(input);
          this.observeHook(frame, (input as unknown as { context: OutcomeContext }).context, result as HookResult); return result;
        } catch (error) {
          if (isAPIError(error)) {
            try { this.observeHook(frame, (input as unknown as { context: OutcomeContext }).context, { response: error, headers: this.apiErrorHeaders(error) }); }
            catch { frame.rejected = true; }
          }
          throw error;
        }
      }) as NonNullable<Middleware>);
      // Per-HTTP request copy, before getHooks captures handlers. Observe full
      // completed middleware body+headers, not transient local header changes.
      ctx.options = { ...ctx.options,
        ...(ctx.options.hooks ? { hooks: { ...ctx.options.hooks, ...(ctx.options.hooks.after ? { after: wrap(ctx.options.hooks.after) } : {}) } } : {}),
        plugins: ctx.options.plugins?.map(plugin => ({ ...plugin, ...(plugin.hooks ? { hooks: { ...plugin.hooks,
          after: plugin.hooks.after?.map(hook => ({ ...hook, handler: wrap(hook.handler) })),
        } } : {}) })),
      };
    },
    hooks: { before: [{ matcher: () => !!this.#restoration.getStore(), handler: createAuthMiddleware(async ctx => {
      const frame = this.#restoration.getStore()!;
      if (!frame.hooksObserved || frame.entered || ctx.request !== frame.request || ctx.path !== "/organization/set-active" || ctx.method !== "POST") throw denied();
      frame.entered = true;
      const logger = ctx.context.logger;
      ctx.context.logger = { level: logger.level, error: () => logger.error("API-token organization restoration failed"),
        warn: () => logger.warn("API-token organization restoration warning"), info: () => {}, debug: () => {}, success: () => {} };
      let returned: unknown = ctx.context.returned;
      Object.defineProperty(ctx.context, "returned", { configurable: true, enumerable: true, get: () => returned,
        set: (value: unknown) => { returned = value; if (this.refusedRestoration(value)) frame.rejected = true; } });
    }) }] },
  };

  async firstFactor(expected: ApiTokenIntentExpectation, factor: ApiTokenFirstFactor, correlation: string, request: Request,
    selection: AuthProvenanceSelection = {}): Promise<ApiTokenCompletionResult> {
    return this.complete(await this.provenance.firstFactor(expected, factor, correlation, request, this.auth.handler, selection), correlation);
  }
  async googleCallback(expected: ApiTokenAttemptExpectation, correlation: string, request: Request): Promise<ApiTokenCompletionResult> {
    return this.complete(await this.provenance.googleCallback(expected, correlation, request, this.auth.handler), correlation);
  }
  async mfa(expected: ApiTokenAttemptExpectation, correlation: string, request: Request): Promise<ApiTokenCompletionResult> {
    return this.complete(await this.provenance.mfa(expected, correlation, request, this.auth.handler), correlation);
  }

  private async complete(result: { response: Response; ticket: AuthProvenanceTicket }, correlation: string): Promise<ApiTokenCompletionResult> {
    const { response, ticket } = result;
    // Pending OAuth or fresh MFA detour is progress only. No primary session
    // validation or restoration can convert that state into verified authority.
    if (ticket.provenance.phase !== "complete") return { response, ticket, proof: null };
    try {
      if ((response.status !== 200 && !(response.status === 302 && response.headers.get("location") === this.urls.review))
        || (response.status === 200 && response.headers.has("location")) || !ticket.provenance.candidateSessionId) throw denied();
      const context = await this.auth.$context;
      // Current production contract is primary sessions, no trusted cache or
      // alternate session store. Future option changes require a new review.
      if (context.options.secondaryStorage || context.options.session?.cookieCache?.enabled) throw denied();
      const cookie = this.sessionCookie(response, context);
      if (response.status === 200) {
        const body = await response.clone().json() as { token?: unknown; user?: { id?: unknown }; error?: unknown; code?: unknown; twoFactorRedirect?: unknown };
        if (!body || body.token !== cookie.token || body.user?.id !== ticket.expected.userId
          || body.error !== undefined || body.code !== undefined || body.twoFactorRedirect) throw denied();
      }
      const input = { expected: ticket.expected, correlation, sessionId: ticket.provenance.candidateSessionId, sessionToken: cookie.token };
      const inspected = await this.issuance.inspect(input);
      const headers = new Headers({ origin: new URL(this.urls.review).origin, "content-type": "application/json", cookie: cookie.header });
      // Preserve only this dispatch's remember preference, never an old browser
      // session cookie or arbitrary inherited header. Signed value is checked by
      // the supported endpoint; it cannot affect the selected authority.
      const remember = this.uniqueCookie(response, context.authCookies.dontRememberToken.name, false);
      if (remember) headers.set("cookie", `${cookie.header}; ${remember.pair}`);
      const request = new Request(`${this.urls.authOrigin}/api/auth/organization/set-active`, {
        method: "POST", headers, body: JSON.stringify({ organizationId: inspected.organizationId }),
      });
      const frame: RestorationFrame = { request, entered: false, rejected: false };
      const restored = await this.#restoration.run(frame, () => this.auth.handler(request));
      if (!frame.entered || !frame.hooksObserved || !frame.endpointObserved || frame.rejected || restored.status !== 200 || restored.headers.has("location")) throw denied();
      const restoredBody = await restored.clone().json() as { id?: unknown; error?: unknown; code?: unknown };
      if (!restoredBody || restoredBody.id !== inspected.organizationId || restoredBody.error !== undefined || restoredBody.code !== undefined) throw denied();
      const restoredCookie = this.sessionCookie(restored, context);
      if (restoredCookie.token !== cookie.token) throw denied();
      const proof = await this.issuance.verify(input);
      // Preserve original endpoint body/redirect contract. Replace matching
      // cookie names with the supported restoration output, avoiding ambiguity.
      const output = new Headers(response.headers);
      const replacement = restored.headers.getSetCookie();
      const names = new Set(replacement.map(value => value.slice(0, value.indexOf("="))));
      const original = output.getSetCookie(); output.delete("set-cookie");
      for (const value of original) if (!names.has(value.slice(0, value.indexOf("=")))) output.append("set-cookie", value);
      for (const value of replacement) output.append("set-cookie", value);
      output.set("cache-control", "no-store");
      return { response: new Response(response.body, { status: response.status, statusText: response.statusText, headers: output }), ticket, proof };
    } catch { throw denied(); }
  }

  private async endpoint(endpoint: Endpoint, args: Parameters<Endpoint>) {
    const frame = this.#restoration.getStore();
    if (!frame) return endpoint(...args);
    if (!frame.entered || frame.endpointObserved || args[0]?.request !== frame.request) throw denied();
    frame.endpointObserved = true;
    try {
      const result = await endpoint(...args);
      if (result instanceof Response) this.observeOutcome(frame, result, undefined);
      else { frame.endpointStatus = result.status; this.observeOutcome(frame, result.response, result.headers); }
      return result;
    } catch (error) {
      if (isAPIError(error)) { frame.endpointStatus = error.statusCode; this.observeOutcome(frame, error, this.apiErrorHeaders(error)); }
      throw error;
    }
  }
  private mergeHeaders(base: HeadersInit | undefined, added: HeadersInit | undefined): Headers {
    const headers = new Headers(base);
    new Headers(added).forEach((value, key) => key === "set-cookie" ? headers.append(key, value) : headers.set(key, value));
    return headers;
  }
  private apiErrorHeaders(error: APIError): Headers {
    const accumulated = (error as unknown as Record<symbol, Headers | undefined>)[errorHeaders];
    return this.mergeHeaders(accumulated, error.headers === accumulated ? undefined : error.headers);
  }
  private observeHook(frame: RestorationFrame, context: { returned?: unknown; responseHeaders?: Headers }, result: { response?: unknown; headers?: Headers } | undefined) {
    try { this.observeOutcome(frame, result?.response === undefined ? context.returned : result.response, this.mergeHeaders(context.responseHeaders, result?.headers)); }
    catch { frame.rejected = true; }
  }
  private observeOutcome(frame: RestorationFrame, response: unknown, accumulated: HeadersInit | undefined) {
    try {
      if (this.refusedRestoration(response)) { frame.rejected = true; return; }
      let status: unknown = frame.endpointStatus ?? 200, headers = new Headers(accumulated);
      if (response instanceof Response) { status = response.status; headers = this.mergeHeaders(response.headers, accumulated); }
      else if (response && typeof response === "object" && "_flag" in response && response._flag === "json") {
        const tagged = response as { status?: number; headers?: HeadersInit; routerResponse?: Response | ResponseInit };
        if (tagged.routerResponse instanceof Response) { status = tagged.routerResponse.status; headers = tagged.routerResponse.headers; }
        else {
          status = tagged.status ?? frame.endpointStatus ?? tagged.routerResponse?.status ?? 200;
          headers = this.mergeHeaders(this.mergeHeaders(tagged.routerResponse?.headers, tagged.headers), accumulated);
        }
      }
      if (status !== 200 || headers.has("location")) frame.rejected = true;
    } catch { frame.rejected = true; }
  }

  private refusedRestoration(value: unknown): boolean {
    try {
      const refused = (metadata: { status?: unknown; headers?: unknown }) => {
        const headers = new Headers(metadata.headers as HeadersInit | undefined);
        return (metadata.status !== undefined && metadata.status !== 200) || headers.has("location");
      };
      if (isAPIError(value)) return true;
      if (value instanceof Response) return refused(value);
      if (!value || typeof value !== "object" || !("_flag" in value) || value._flag !== "json") return false;
      const tagged = value as { status?: unknown; headers?: unknown; routerResponse?: unknown };
      if (refused(tagged)) return true;
      if (tagged.routerResponse === undefined || tagged.routerResponse === null) return false;
      if (tagged.routerResponse instanceof Response) return refused(tagged.routerResponse);
      if (typeof tagged.routerResponse !== "object" || Array.isArray(tagged.routerResponse)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(tagged.routerResponse))) return true;
      return refused(tagged.routerResponse);
    } catch { return true; }
  }

  private uniqueCookie(response: Response, name: string, required: boolean) {
    const values = response.headers.getSetCookie();
    if (values.reduce((n, value) => n + value.length, 0) > 32_768) throw denied();
    const matches = values.filter(value => value.startsWith(`${name}=`) || value.startsWith(`${name}.`));
    if (matches.length !== 1 || !matches[0]!.startsWith(`${name}=`)) { if (!required && matches.length === 0) return null; throw denied(); }
    const [pair, ...rawAttributes] = matches[0]!.split(";");
    if (!pair || /[\u0000-\u0020\u007f,]/.test(pair)) throw denied();
    const attributes = new Map<string, string>();
    for (const raw of rawAttributes) {
      const [key, ...value] = raw.trim().split("="); const normalized = key!.toLowerCase();
      if (!normalized || attributes.has(normalized)) throw denied(); attributes.set(normalized, value.join("="));
    }
    const value = pair.slice(name.length + 1);
    if (!value || (attributes.has("max-age") && (!/^\d+$/.test(attributes.get("max-age")!) || Number(attributes.get("max-age")) <= 0))
      || (attributes.has("expires") && !(new Date(attributes.get("expires")!).getTime() > Date.now()))) throw denied();
    return { pair, value, attributes };
  }
  private sessionCookie(response: Response, context: AuthContext) {
    const expected = context.authCookies.sessionToken;
    const cookie = this.uniqueCookie(response, expected.name, true)!;
    const options = expected.attributes;
    if (cookie.attributes.get("path") !== (options.path ?? "/") || cookie.attributes.get("domain") !== options.domain
      || cookie.attributes.has("secure") !== !!options.secure || !cookie.attributes.has("httponly")
      || cookie.attributes.get("samesite")?.toLowerCase() !== (typeof options.sameSite === "string" ? options.sameSite.toLowerCase() : "lax")) throw denied();
    const decoded = decodeURIComponent(cookie.value), dot = decoded.lastIndexOf(".");
    if (dot < 1) throw denied();
    const token = decoded.slice(0, dot), signature = decoded.slice(dot + 1);
    if (!/^[A-Za-z0-9_-]{20,256}$/.test(token) || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) throw denied();
    // Exact Better Call 1.3.7 signed-cookie encoding (SHA-256 HMAC, base64).
    // This verifies the existing supported session cookie, never a new auth mode.
    const actual = Buffer.from(signature, "base64"), desired = createHmac("sha256", context.secret).update(token).digest();
    if (actual.length !== desired.length || !timingSafeEqual(actual, desired)) throw denied();
    return { token, header: cookie.pair };
  }
}
