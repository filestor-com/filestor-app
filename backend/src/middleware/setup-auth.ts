import type { Auth } from "../auth";
import { allowSignUpFor, allowOrgCreationFor } from "../auth";
import { sessionClientHeaders } from "../security";
import { parseCookieNameValues } from "../utils/cookies";
import { SetupAuthRejected, type SetupAuthPort, type SetupFinalizeAuthPort, type SetupEntity, type InitialSetupInput } from "../services/setup-initialization.service";

/** One request's Better Auth transport state; never escapes to the use case. */
export interface SetupRequestSession extends SetupAuthPort, SetupFinalizeAuthPort {
  readonly setCookieHeaders: readonly string[];
}

export class BetterAuthSetupSession implements SetupRequestSession {
  private readonly internalCookies: string[] = [];
  constructor(private readonly auth: Auth, private readonly request: Request, private readonly resume = false) {}

  get setCookieHeaders() { return this.internalCookies; }

  async currentUser(): Promise<SetupEntity | null> {
    const session = await this.auth.api.getSession({ headers: this.request.headers });
    return session?.user ?? null;
  }

  private headers() {
    const headers = new Headers();
    const cookies = [this.resume ? this.request.headers.get("cookie") : null, parseCookieNameValues(this.internalCookies)].filter(Boolean);
    if (cookies.length) headers.set("cookie", cookies.join("; "));
    return headers;
  }

  private accept(response: Response, message: string) {
    if (!response.ok) throw new SetupAuthRejected(message, response.status >= 400 ? response.status : 500);
    this.internalCookies.push(...response.headers.getSetCookie());
  }

  async signUp(input: Pick<InitialSetupInput, "email" | "username" | "password">): Promise<SetupEntity> {
    allowSignUpFor(input.email);
    const response = await this.auth.api.signUpEmail({
      body: { email: input.email, password: input.password, name: input.username, username: input.username },
      headers: sessionClientHeaders(this.request), asResponse: true,
    });
    this.accept(response, "Failed to create user");
    return (await response.json()).user;
  }

  async signIn(input: Pick<InitialSetupInput, "username" | "password">): Promise<void> {
    const response = await this.auth.api.signInUsername({
      body: { username: input.username, password: input.password },
      headers: sessionClientHeaders(this.request), asResponse: true,
    });
    this.accept(response, "Failed to establish authenticated session");
  }

  async createOrganization(userId: string, name: string, slug: string): Promise<SetupEntity> {
    allowOrgCreationFor(userId);
    const response = await this.auth.api.createOrganization({ body: { name, slug }, headers: this.headers(), asResponse: true });
    this.accept(response, "Failed to create organization");
    return response.json();
  }

  async activateOrganization(organizationId: string): Promise<void> {
    const response = await this.auth.api.setActiveOrganization({ body: { organizationId }, headers: this.headers(), asResponse: true });
    if (response.ok) this.internalCookies.push(...response.headers.getSetCookie());
  }
}
