import type { ApiArea, ApiField } from "./types";

const tokenId: ApiField = { name: "id", type: "string", required: true, description: "The token's `id` (22 characters)." };
const sessionId: ApiField = { name: "id", type: "string", required: true, description: "The session's `id` from List your sessions." };
const rateLimited = (perToken: number, perUser: number) =>
  `Limited to ${perToken} per token and ${perUser} per user every 5 minutes; after that it returns 429 \`API_TOKEN_RATE_LIMITED\` with \`Retry-After\`.`;

export const accountArea: ApiArea = {
  slug: "account",
  title: "Account and tokens",
  blurb: "Who you are, your profile, workspaces, browser sessions and API tokens.",
  intro:
    "These endpoints act on the token's user. Apart from Get the principal and the token's own metadata, they need account-wide " +
    "permissions, which reach beyond the token's workspace: your profile, your memberships in every workspace, your browser sessions and " +
    "all your tokens. None of them checks the workspace's subscription, so they keep working while billing has lapsed.",
  prefixes: ["/api/principal", "/api/account", "/api/token"],
  groups: [
    {
      id: "identity",
      title: "Identity and profile",
      endpoints: [
        {
          id: "get-principal", method: "GET", path: "/api/principal", title: "Get the principal", scopes: [],
          summary: "Returns the token's user, the token's ID, scopes and expiry, and the workspace it works in with your role there. Any valid token can call it.",
          response: "200 with a Principal.",
          notes: ["A query string or a body returns 400 `INVALID_QUERY` or `INVALID_BODY`."],
        },
        {
          id: "get-profile", method: "GET", path: "/api/account/profile", title: "Get your profile", scopes: ["account:profile:read"],
          summary: "Returns your account's name, email, username and whether two-factor sign-in is on.",
          response: "200 with a Profile.",
        },
        {
          id: "list-linked-accounts", method: "GET", path: "/api/account/linked-accounts", title: "List your sign-in methods", scopes: ["account:accounts:read"],
          summary: "Lists the sign-in methods linked to your account, such as a password or Google, oldest first. No provider credentials are returned.",
          response: "200 with `{ accounts: LinkedAccount[] }`.",
        },
      ],
    },
    {
      id: "workspaces",
      title: "Your workspaces",
      intro:
        "A token works in one workspace, but these endpoints see every workspace you belong to. Creating a workspace doesn't add it to the " +
        "token: to work there, create a token for it in the app.",
      endpoints: [
        {
          id: "list-organizations", method: "GET", path: "/api/account/organizations", title: "List your workspaces", scopes: ["account:organizations:read"],
          summary: "Lists every workspace you're a member of, oldest first, in one response.",
          response: "200 with `{ organizations: Organization[] }`.",
        },
        {
          id: "check-slug", method: "POST", path: "/api/account/organization-slugs/check", title: "Check a workspace slug", scopes: ["account:organizations:create"], handValidated: true,
          summary: "Checks whether a slug is free for a new workspace. A slug you already use reports `available: false`.",
          body: [
            { name: "slug", type: "string", required: true, description: "1–64 characters: lowercase letters and digits, in words joined by single hyphens, e.g. `acme-research`." },
          ],
          exampleBody: { slug: "acme-research" },
          response: "200 with `{ available: boolean }`.",
          notes: [
            "The body must be exactly `{ slug }`, sent as `application/json`; any other field, or a slug outside the grammar, returns 400 `INVALID_BODY`.",
            rateLimited(30, 60),
          ],
        },
        {
          id: "create-organization", method: "POST", path: "/api/account/organizations", title: "Create a workspace", scopes: ["account:organizations:create"], handValidated: true,
          summary:
            "Creates a workspace with you as its only owner. You need to be an owner or admin of at least one workspace, " +
            "otherwise it returns 403 `ORGANIZATION_CREATE_FORBIDDEN`.",
          body: [
            { name: "name", type: "string", required: true, description: "1–100 characters, without leading or trailing spaces, control characters or invisible formatting characters. Stored as given." },
            { name: "slug", type: "string", required: true, description: "The same grammar as Check a workspace slug." },
          ],
          exampleBody: { name: "Acme Research", slug: "acme-research" },
          response: "201 with `{ organization: Organization, membership: { id, role: \"owner\", createdAt } }`.",
          notes: [
            "The body must be exactly `{ name, slug }`, sent as `application/json`; anything else returns 400 `INVALID_BODY`. A slug that is taken returns 409 `ORGANIZATION_SLUG_TAKEN`.",
            `${rateLimited(5, 10)} An attempt whose slug turns out to be taken still counts.`,
          ],
        },
        {
          id: "leave-organization", method: "POST", path: "/api/account/organizations/{organizationId}/leave", title: "Leave a workspace", scopes: ["account:memberships:manage"],
          summary:
            "Removes your membership of a workspace, which can be the token's own. Leaving deletes every token you have for that workspace, " +
            "so leaving the token's own workspace ends this token too.",
          pathParams: [{ name: "organizationId", type: "string", required: true, description: "The workspace's `id`." }],
          response: "204 with no body.",
          notes: [
            "A workspace you aren't a member of returns 404 `MEMBERSHIP_NOT_FOUND`. If you're its only owner, it returns 409 `ORGANIZATION_LAST_OWNER`: make someone else an owner first.",
            rateLimited(5, 10),
            "If you left the token's own workspace and the reply is lost, the token can't tell you what happened: later requests with it return 401.",
          ],
        },
      ],
    },
    {
      id: "sessions",
      title: "Browser sessions",
      intro:
        "Sessions are where you're signed in to the app. A token isn't a session, so no session is marked as the current one, " +
        "and signing sessions out never revokes an API token.",
      endpoints: [
        {
          id: "list-sessions", method: "GET", path: "/api/account/sessions", title: "List your sessions", scopes: ["account:sessions:read"],
          summary: "Lists your active browser sessions, newest first. Session secrets and IP addresses are never returned.",
          response: "200 with `{ sessions: Session[] }`.",
        },
        {
          id: "revoke-session", method: "DELETE", path: "/api/account/sessions/{id}", title: "Sign out a session", scopes: ["account:sessions:revoke"],
          summary: "Signs out one session.",
          pathParams: [sessionId],
          response: "204 with no body.",
          notes: ["An unknown, expired or someone else's session returns 404 `ACCOUNT_SESSION_NOT_FOUND`. A query string or a body returns 400 `ACCOUNT_SESSION_INVALID_INPUT`."],
        },
        {
          id: "revoke-sessions", method: "DELETE", path: "/api/account/sessions", title: "Sign out every session", scopes: ["account:sessions:revoke"], handValidated: true,
          summary: "Signs you out of the app everywhere, or everywhere except one session you name.",
          query: [
            { name: "except", type: "string", description: "A session to keep signed in (1–128 characters). It must be one of your active sessions, or nothing is signed out and the request returns 404." },
          ],
          exampleQuery: "except=SESSION_ID",
          response: "204 with no body.",
          notes: ["Any other query parameter, a repeated `except`, or a body returns 400 `ACCOUNT_SESSION_INVALID_INPUT`."],
        },
      ],
    },
    {
      id: "tokens",
      title: "API tokens",
      intro:
        "A token can read and revoke itself without any scope. With account permissions it can also list, rename and revoke your other tokens, " +
        "in every workspace. Tokens can't be created, shown again, re-scoped or extended through the API: do that in the app.",
      endpoints: [
        {
          id: "get-self", method: "GET", path: "/api/token/self", title: "Get this token", scopes: [],
          summary: "Returns the calling token's metadata.",
          response: "200 with a Token.",
          notes: ["A query string or a body returns 400 `API_TOKEN_INVALID_INPUT`."],
        },
        {
          id: "revoke-self", method: "DELETE", path: "/api/token/self", title: "Revoke this token", scopes: [],
          summary: "Revokes the calling token. This request completes; every later request with the token returns 401, including a retry of this one.",
          response: "204 with no body.",
          notes: ["A query string or a body returns 400 `API_TOKEN_INVALID_INPUT`, and nothing is revoked."],
        },
        {
          id: "list-tokens", method: "GET", path: "/api/token/owned", title: "List your tokens", scopes: ["account:tokens:read"], handValidated: true,
          summary:
            "Lists every token you have, in every workspace, including revoked and expired ones. " +
            "They're ordered by workspace ID, then creation time.",
          query: [
            { name: "limit", type: "integer", description: "Page size, 1–100 (default 50)." },
            { name: "cursor", type: "string", description: "The `nextCursor` from the previous page." },
          ],
          exampleQuery: "limit=20",
          response: "200 with `{ items: Token[], nextCursor }`.",
          notes: ["Any other query parameter, a repeated one or an out-of-range value returns 400 `API_TOKEN_INVALID_INPUT`."],
        },
        {
          id: "rename-token", method: "PATCH", path: "/api/token/owned/{id}", title: "Rename a token", scopes: ["account:tokens:rename"], handValidated: true,
          summary: "Changes a token's name. Nothing else about it changes.",
          pathParams: [tokenId],
          body: [
            { name: "name", type: "string", required: true, description: "1–80 characters after leading and trailing spaces are trimmed, with no control characters." },
          ],
          exampleBody: { name: "CI deploy" },
          response: "200 with the Token.",
          notes: [
            "The body must be exactly `{ name }`, sent as `application/json`; anything else returns 400 `API_TOKEN_INVALID_INPUT`.",
            "An unknown token, or someone else's, returns 404 `API_TOKEN_NOT_FOUND`.",
          ],
        },
        {
          id: "revoke-token", method: "DELETE", path: "/api/token/owned/{id}", title: "Revoke a token", scopes: ["account:tokens:revoke"],
          summary: "Revokes one of your tokens, in any workspace. Revoking can't be undone. Revoking a token that's already revoked succeeds and keeps its original `revokedAt`.",
          pathParams: [tokenId],
          response: "204 with no body.",
          notes: [
            "An unknown token, or someone else's, returns 404 `API_TOKEN_NOT_FOUND`. A query string or a body returns 400 `API_TOKEN_INVALID_INPUT`.",
          ],
        },
      ],
    },
    {
      id: "approval-requests",
      title: "Approval requests",
      intro:
        "When an endpoint needs approval in the app, its first call returns 403 `ACTION_REAUTH_REQUIRED` with an `actionProof` " +
        "(see Approval in the app in the overview). These two endpoints check or cancel such a request. They take no scope, only the token " +
        "that made the request can see it, and they accept no query string or body (400 `ACTION_PROOF_INVALID_INPUT`).",
      endpoints: [
        {
          id: "get-action-proof", method: "GET", path: "/api/token/action-proofs/{id}", title: "Check an approval request", scopes: [],
          summary: "Returns the request's current state, for example to wait until a person has approved it before retrying.",
          pathParams: [{ name: "id", type: "string", required: true, description: "The `actionProof.id` from the 403 response: 22 base64url characters (`A`–`Z`, `a`–`z`, `0`–`9`, `-`, `_`) for 16 bytes, so the last one is always `A`, `Q`, `g` or `w`." }],
          response: "200 with an ActionProof. 404 `ACTION_PROOF_NOT_FOUND` for an unknown request or another token's.",
          notes: ["An ID in another format is the same 404 from the API. The command-line tool checks the format first and refuses another value with `INVALID_INPUT` (keyword `pattern` at `/id`) before sending anything."],
        },
        {
          id: "cancel-action-proof", method: "DELETE", path: "/api/token/action-proofs/{id}", title: "Cancel an approval request", scopes: [],
          summary: "Withdraws a request so it can no longer be approved or used.",
          pathParams: [{ name: "id", type: "string", required: true, description: "The `actionProof.id` from the 403 response, in the format Check an approval request describes." }],
          response: "204. 404 `ACTION_PROOF_NOT_FOUND` for an unknown request or another token's, or an ID in another format; the command-line tool refuses that one locally with `INVALID_INPUT`.",
        },
      ],
    },
  ],
  objects: [
    {
      name: "ActionProof",
      description: "A request waiting for, or past, approval in the app.",
      fields: [
        { name: "id", type: "string", description: "Send it back as `X-Filestor-Action-Proof` when retrying the approved request." },
        { name: "state", type: "string", description: "`pending`, `approving`, `approved`, `redeemed`, `denied`, `canceled`, `expired` or `invalid`." },
        { name: "operationId", type: "string", description: "Which operation it is for." },
        { name: "expiresAt", type: "string", description: "ISO 8601: when the current state runs out." },
        { name: "approvalPath", type: "string", description: "Open it on https://www.filestor.com to approve or deny." },
      ],
    },
    {
      name: "Principal",
      description: "Who is calling, as Get the principal returns it.",
      fields: [
        { name: "user", type: "{ id, name }", description: "The token's user." },
        { name: "authentication", type: "object", description: "`{ kind: \"apiToken\", id, scopes, expiresAt }`: the token's ID, its scopes and when it expires." },
        { name: "organization", type: "object", description: "`{ id, memberId, role, recognizedRole }`: the token's workspace, your membership in it, your role as stored, and `recognizedRole`, the role Filestor applies (`owner`, `admin`, `editor` or `viewer`)." },
      ],
    },
    {
      name: "Profile",
      description: "Your account.",
      fields: [
        { name: "id", type: "string", description: "Your user ID." },
        { name: "name / email", type: "string", description: "Your name and email address." },
        { name: "emailVerified", type: "boolean", description: "Whether the email address is verified." },
        { name: "image", type: "string | null", description: "Your avatar URL." },
        { name: "username / displayUsername", type: "string | null", description: "Your username, if you have one." },
        { name: "twoFactorEnabled", type: "boolean", description: "Whether two-factor sign-in is on." },
        { name: "createdAt / updatedAt", type: "string", description: "ISO 8601 timestamps." },
      ],
    },
    {
      name: "LinkedAccount",
      description: "One way you sign in.",
      fields: [
        { name: "id", type: "string", description: "The link's ID." },
        { name: "providerId", type: "string", description: "The sign-in method, e.g. `credential` (email and password) or `google`." },
        { name: "accountId", type: "string", description: "Your account's ID at the provider." },
        { name: "scopes", type: "string[]", description: "The OAuth scopes recorded for the link; empty when there are none." },
        { name: "createdAt / updatedAt", type: "string", description: "ISO 8601 timestamps." },
      ],
    },
    {
      name: "Organization",
      description: "A workspace you belong to.",
      fields: [
        { name: "id", type: "string", description: "The workspace's ID." },
        { name: "name", type: "string", description: "Its name." },
        { name: "slug", type: "string", description: "Its unique slug." },
        { name: "logo", type: "string | null", description: "Its logo URL." },
        { name: "metadata", type: "string | null", description: "Stored metadata, as text." },
        { name: "createdAt", type: "string", description: "ISO 8601 timestamp." },
      ],
    },
    {
      name: "Session",
      description: "A browser session where you're signed in to the app.",
      fields: [
        { name: "id", type: "string", description: "The session's ID. It identifies the session; it isn't a credential." },
        { name: "createdAt / updatedAt", type: "string", description: "When the session started and was last refreshed." },
        { name: "expiresAt", type: "string", description: "When it expires." },
        { name: "userAgent", type: "string | null", description: "The browser that signed in, up to 512 characters." },
      ],
    },
    {
      name: "Token",
      description: "An API token's metadata. The secret is never returned after the token is created.",
      fields: [
        { name: "id", type: "string", description: "The token's ID (22 characters)." },
        { name: "formatVersion", type: "integer", description: "Always `1`." },
        { name: "name", type: "string", description: "Its name." },
        { name: "organizationId / memberId", type: "string", description: "The workspace it works in, and the membership it acts through." },
        { name: "scopes", type: "string[]", description: "What it may do." },
        { name: "createdAt / expiresAt", type: "string", description: "ISO 8601 timestamps." },
        { name: "revokedAt", type: "string | null", description: "When it was revoked; null while it's active." },
        { name: "lastUsedAt", type: "string | null", description: "When it last authenticated a request it was allowed to make, recorded after the response and at most once a minute; null when no use is recorded." },
      ],
    },
  ],
};
