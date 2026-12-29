/**
 * MED-601: withhold invitation IDs from Better Auth's session invitation
 * reads unless the caller's live role may act on invitations.
 *
 * Better Auth restricts invitation rows to managers. On successful reads,
 * recheck invitation:cancel per organization and null IDs if authority
 * changed or could not be confirmed. Never restore filtered rows.
 * Public signup separately requires the emailed acceptance secret (SEC-02).
 * See `docs/design/session-invitation-id-visibility.md`.
 */
import type { Auth } from "../auth";
import type { InvitationIdVisibilityService } from "../services/invitation-id-visibility";

/** Exact Better Auth paths that return invitation rows to members. Better
 *  Auth's router matches paths exactly (no trailing slash, no repeated or
 *  encoded separators), so an exact pathname match covers every variant it
 *  serves. */
const INVITATION_READ_PATHS = new Map<string, "list" | "organization">([
  ["/api/auth/organization/list-invitations", "list"],
  ["/api/auth/organization/get-full-organization", "organization"],
]);

export function isInvitationReadPath(pathname: string): boolean {
  return INVITATION_READ_PATHS.has(pathname);
}

type InvitationRow = Record<string, unknown>;

function invitationRows(kind: "list" | "organization", body: unknown): InvitationRow[] | null | "invalid" {
  if (kind === "list") return Array.isArray(body) ? body as InvitationRow[] : "invalid";
  if (body === null) return null;
  if (typeof body !== "object" || Array.isArray(body)) return "invalid";
  const rows = (body as { invitations?: unknown }).invitations;
  return Array.isArray(rows) ? rows as InvitationRow[] : "invalid";
}

async function sessionUserId(auth: Auth, request: Request): Promise<string | null> {
  try {
    const session = await auth.api.getSession({
      headers: request.headers,
      query: { disableCookieCache: true, disableRefresh: true },
    });
    return session?.user?.id ?? null;
  } catch (error) {
    console.error("invitation-id-projection: session lookup failed", { error });
    return null;
  }
}

function unavailable(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("set-cookie");
  headers.set("content-type", "application/json");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify({ error: "Invitation list unavailable" }), { status: 500, headers });
}

/** Returns `response` unchanged unless it is a successful Better Auth
 *  invitation read; then a copy whose invitation IDs are visible only to
 *  members allowed to act on invitations. Never returns an unprojected
 *  invitation body: anything it cannot parse becomes a 500. */
export async function projectInvitationIds(params: {
  auth: Auth;
  visibility: Pick<InvitationIdVisibilityService, "idsVisible">;
  request: Request;
  response: Response;
}): Promise<Response> {
  const { auth, visibility, request, response } = params;
  const kind = INVITATION_READ_PATHS.get(new URL(request.url).pathname);
  if (!kind || response.status !== 200) return response;

  let body: unknown;
  try {
    body = JSON.parse(await response.text());
  } catch {
    return unavailable(response);
  }
  const rows = invitationRows(kind, body);
  if (rows === "invalid") return unavailable(response);

  if (rows !== null && rows.length > 0) {
    const userId = await sessionUserId(auth, request);
    const visible = new Map<string, boolean>();
    for (const row of rows) {
      if (row === null || typeof row !== "object" || Array.isArray(row)) return unavailable(response);
      const organizationId = row.organizationId;
      let allowed = false;
      if (userId !== null && typeof organizationId === "string") {
        if (!visible.has(organizationId)) {
          visible.set(organizationId, await visibility.idsVisible(userId, organizationId));
        }
        allowed = visible.get(organizationId) === true;
      }
      if (!allowed) row.id = null;
    }
  }

  const headers = new Headers(response.headers);
  headers.delete("content-length");
  // The body now depends on the caller's role; never let a shared cache
  // serve one member's projection to another.
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status: response.status, statusText: response.statusText, headers });
}
