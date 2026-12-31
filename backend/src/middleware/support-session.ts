import type { Auth } from "../auth";
import { maybeRateLimit } from "../security";
import { DomainError, ForbiddenError } from "../services/errors";
import { isActiveBan } from "../services/identity-policy";
import type { SupportActor } from "../services/support.service";

export type SupportScopeQuery = { userId?: string; staff?: string };

export function supportGate(origins: boolean | string[]) {
  return ({ request, set }: { request: Request; set: { headers: Record<string, unknown> } }) => {
    set.headers["cache-control"] = "private, no-store";
    if (request.method === "GET") return;
    const origin = request.headers.get("origin");
    if (!origin || origin === "null" || !Array.isArray(origins) || !origins.includes(origin)) {
      throw new ForbiddenError();
    }
    if (request.method !== "POST") return;
    const path = new URL(request.url).pathname.replace(/\/$/, "");
    if (path.endsWith("/tickets")) return maybeRateLimit(request, "support-create", 900_000, 5) ?? undefined;
    if (path.endsWith("/lookup")) return maybeRateLimit(request, "support-lookup", 900_000, 20) ?? undefined;
    if (path.includes("/files/")) return maybeRateLimit(request, "support-file", 900_000, 100) ?? undefined;
  };
}

// Account support must also work without an active organization or subscription.
export async function supportActor(auth: Auth, request: Request, query: SupportScopeQuery): Promise<SupportActor> {
  const current = await auth.api.getSession({
    headers: request.headers, query: { disableCookieCache: true, disableRefresh: true },
  });
  if (!current || !(new Date(current.session.expiresAt) > new Date())) throw new DomainError("Sign in to view tickets.", 401);
  const { user, session } = current;
  if (user.id !== query.userId || session.impersonatedBy != null ||
      (user.banExpires != null && !Number.isFinite(new Date(user.banExpires).getTime())) ||
      isActiveBan({ banned: user.banned ?? null, banExpires: user.banExpires ?? null }, new Date())) throw new ForbiddenError();
  return { user, principal: { kind: "session", impersonated: false }, staff: query.staff === "true" };
}

// Validation may echo the submitted credentials and driver errors can include
// query parameters. Neither belongs in responses or generic error logs.
export function supportError({ error, code }: { error: unknown; code: string | number }) {
  if (error instanceof DomainError) return;
  const invalid = code === "VALIDATION" || code === "PARSE" || code === "INVALID_FILE_TYPE";
  return Response.json({ error: invalid ? "Check your ticket details." : "Support is unavailable." }, {
    status: invalid ? 422 : 500, headers: { "Cache-Control": "private, no-store" },
  });
}
