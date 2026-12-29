import type { Auth } from "../auth";
import { allowSignUpFor } from "../auth";
import { parseCookieNameValues } from "../utils/cookies";
import type { InvitationAccountPort, InvitationAccountSession, InvitationSessionPort } from "../services/invitation.service";

/** Better Auth's `code` from a refused response body, if it has one. */
async function errorCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string") return (body as { code: string }).code;
  } catch {
    // Not JSON: no code.
  }
  return undefined;
}

/** One already-authenticated acceptance. Credentials and response cookies
 * stay request-scoped; the service sees only identity and operation outcomes. */
export class BetterAuthExistingInvitationSession implements InvitationSessionPort {
  readonly #cookies: string[] = [];
  readonly #headers: Headers;

  constructor(private readonly auth: Pick<Auth, "api">, headers: Headers) {
    this.#headers = new Headers(headers);
  }

  async currentEmail(): Promise<string | null> {
    const session = await this.auth.api.getSession({ headers: this.#headers });
    return session?.user?.email ?? null;
  }

  async acceptInvitation(invitationId: string) {
    const response = await this.auth.api.acceptInvitation({
      body: { invitationId }, headers: this.#headers, asResponse: true,
    });
    if (!response.ok) return { ok: false as const, status: response.status, code: await errorCode(response) };
    this.#cookies.push(...response.headers.getSetCookie());
    return { ok: true as const };
  }

  async setActiveOrganization(organizationId: string): Promise<void> {
    const headers = new Headers(this.#headers);
    if (this.#cookies.length > 0) headers.set("cookie", parseCookieNameValues(this.#cookies));
    const response = await this.auth.api.setActiveOrganization({
      body: { organizationId }, headers, asResponse: true,
    });
    if (response.ok) this.#cookies.push(...response.headers.getSetCookie());
  }

  setCookieHeaders(): string[] {
    return [...this.#cookies];
  }
}

/**
 * SEC-02: the Better Auth adapter behind the password invitation acceptance
 * (`acceptInvitationWithPassword`). It owns the transport details the service
 * must not see: Better Auth `Response`s, the Set-Cookie values each call
 * returns, and the `cookie` header that chains them into the next call. The
 * controller forwards `setCookieHeaders()` to the browser.
 */
export class BetterAuthInvitationAccountSession implements InvitationAccountSession {
  readonly #cookies: string[] = [];

  /** `clientHeaders`: the caller's normalized X-Forwarded-For and User-Agent
   *  (`sessionClientHeaders`), so the sessions Better Auth mints here record
   *  the real client address (docs/design/security-client-address.md). */
  constructor(private readonly auth: Pick<Auth, "api">, private readonly clientHeaders?: Headers) {}

  /** Every Set-Cookie collected so far, for the HTTP response. */
  setCookieHeaders(): string[] {
    return [...this.#cookies];
  }

  async signUp(input: { email: string; username: string; password: string }) {
    // Skip personal-workspace auto-provisioning: this account joins the
    // invitation's organization instead.
    allowSignUpFor(input.email);
    let response: Response;
    try {
      response = await this.auth.api.signUpEmail({
        body: { email: input.email, password: input.password, name: input.username, username: input.username },
        ...(this.clientHeaders ? { headers: this.clientHeaders } : {}),
        asResponse: true,
      });
    } catch (err) {
      // The username plugin throws an APIError (rather than answering a
      // non-ok Response) for invalid, too-short and taken usernames.
      return { ok: false as const, status: 400, message: err instanceof Error && err.message ? err.message : "Failed to create user" };
    }
    if (!response.ok) {
      return { ok: false as const, status: response.status, message: await refusalMessage(response, "Failed to create user") };
    }
    this.#collect(response);
    const body = await response.json() as { user: { id: string } };
    return { ok: true as const, userId: body.user.id };
  }

  async signIn(input: { username: string; password: string }) {
    const response = await this.auth.api.signInUsername({
      body: { username: input.username, password: input.password },
      ...(this.clientHeaders ? { headers: this.clientHeaders } : {}),
      asResponse: true,
    });
    if (!response.ok) return { ok: false as const, status: response.status };
    this.#collect(response);
    return { ok: true as const };
  }

  async acceptInvitation(invitationId: string) {
    const response = await this.auth.api.acceptInvitation({
      body: { invitationId },
      headers: this.#cookieHeader(),
      asResponse: true,
    });
    if (!response.ok) return { ok: false as const, status: response.status, code: await errorCode(response) };
    this.#collect(response);
    return { ok: true as const };
  }

  async setActiveOrganization(organizationId: string): Promise<void> {
    const response = await this.auth.api.setActiveOrganization({
      body: { organizationId },
      headers: this.#cookieHeader(),
      asResponse: true,
    });
    if (response.ok) this.#collect(response);
  }

  #collect(response: Response): void {
    this.#cookies.push(...response.headers.getSetCookie());
  }

  #cookieHeader(): Headers {
    const headers = new Headers();
    headers.set("cookie", parseCookieNameValues(this.#cookies));
    return headers;
  }
}

/** Better Auth's own message ("Username is too short") when it sent one. */
async function refusalMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.clone().json() as { message?: unknown; error?: unknown } | null;
    if (body && typeof body.message === "string") return body.message;
    if (body && typeof body.error === "string") return body.error;
  } catch { /* fall through to the generic message */ }
  return fallback;
}

/** The Better Auth accounts port, plus a per-request variant that carries the
 *  caller's client headers into the sessions it mints. */
export interface BetterAuthInvitationAccounts extends InvitationAccountPort<BetterAuthInvitationAccountSession> {
  forClient(clientHeaders: Headers): InvitationAccountPort<BetterAuthInvitationAccountSession>;
  fromSession(headers: Headers): BetterAuthExistingInvitationSession;
}

/** Composition-root factory (see `createApp`). */
export function createBetterAuthInvitationAccounts(auth: Pick<Auth, "api">): BetterAuthInvitationAccounts {
  return {
    begin: () => new BetterAuthInvitationAccountSession(auth),
    forClient: (clientHeaders) => ({ begin: () => new BetterAuthInvitationAccountSession(auth, clientHeaders) }),
    fromSession: (headers) => new BetterAuthExistingInvitationSession(auth, headers),
  };
}
