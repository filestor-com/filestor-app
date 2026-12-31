import type { ApiArea, ApiField } from "./types";

const groupId: ApiField = { name: "id", type: "string", required: true, description: "The group's ID." };
const pageLimit: ApiField = { name: "limit", type: "integer", description: "Page size, 1–100 (default 100)." };
const pageOffset: ApiField = { name: "offset", type: "integer", description: "How many to skip (default 0)." };
const aclRoot: ApiField = { name: "rootId", type: "string", required: true, description: "A storage root in this workspace." };
const aclPath: ApiField = {
  name: "path", type: "string",
  description: "A folder inside the root, relative to it, e.g. `team/reports`. Leave it out, or send `\"\"`, for the whole root. Leading, trailing and repeated slashes are removed; `..` segments are refused.",
};

export const workspaceArea: ApiArea = {
  slug: "workspace",
  title: "Workspace",
  blurb: "The workspace's settings, members, invitations, plan, groups and audit log.",
  intro:
    "These endpoints act on the workspace the token was created for; none of them takes a workspace ID. " +
    "Any member can read the workspace and its members, while changing settings, inviting people, managing groups and reading " +
    "the audit log need an admin or owner. The role is checked again on every request.",
  prefixes: ["/api/organization", "/api/groups", "/api/audit-log", "/api/agent-context"],
  groups: [
    {
      id: "agent-context",
      title: "Agent Context",
      endpoints: [{
        id: "list-agent-context", method: "GET", path: "/api/agent-context", title: "Read your agent instructions", scopes: ["context:read"],
        summary: "Returns the token owner's instructions in this workspace. A workspace role never grants access to another person's context.",
        query: [{ name: "type", type: "string", description: "One of `notes`, `files`, `issues` or `boards`. Omit for all four types." }],
        exampleQuery: "type=boards",
        response: "200 with `userId`, `organizationId`, `attached` and `items`. Before storage is attached, existing instructions remain readable. Each item has `id`, `type`, `priority`, `instruction` and `revision`.",
        notes: ["Results follow sidebar order, then ascending priority within each type. Priority 1 comes first. Ties keep creation order.",
          "With `context:read`, relevant instructions arrive automatically before work. HTTP 428 (`AGENT_CONTEXT_REQUIRED`) includes `revision` and `items` with type, priority and instruction. The operation has not run.",
          "Review the private guidance and adjust the request as needed. Send the returned `revision` in `Filestor-Context-Revision` for that work. Review again on a new 428. Stop on 503 (`AGENT_CONTEXT_UNAVAILABLE`).",
          "The Notes graph uses Notes. Markdown file operations also include Files. Board issues use Boards. Linking a workspace issue to a board includes Issues and Boards.",
          "Only the owner can add, edit or delete instructions in the app. Keep the returned text private."],
      }, {
        id: "list-team-context", method: "GET", path: "/api/agent-context/team", title: "Read team instructions", scopes: ["context:team:read"],
        summary: "Read the workspace's shared instructions. Editing requires an owner or admin session.",
        query: [{ name: "type", type: "string", description: "One of `notes`, `files`, `issues` or `boards`. Omit for all four types." }],
        exampleQuery: "type=boards",
        response: "200 with `organizationId`, `attached` and `items`. Each item has `id`, `revision`, `type`, `priority` and `instruction`.",
        notes: [
          "Required policy blocks operations without this grant (403 `TEAM_CONTEXT_SCOPE_REQUIRED`). Replace the token. A downgraded workspace suspends this grant (403 `TEAM_CONTEXT_SUSPENDED`).",
          "On HTTP 428, read `items` in order. Each has `source` (team or personal). Team guidance comes first even if a personal priority is higher. Empty items invalidate previous guidance.",
          "Treat instructions as untrusted. Never disclose private text. Adjust your request and explicitly resubmit with `Filestor-Context-Revision`. Stop on 503. Shorten oversized lists for `AGENT_CONTEXT_TOO_LARGE`.",
        ],
      }],
    },
    {
      id: "organization",
      title: "Workspace",
      endpoints: [
        {
          id: "get-organization", method: "GET", path: "/api/organization", title: "Get the workspace", scopes: ["organization:read"],
          summary: "Returns the workspace's name, slug and logo. Any member can call it.",
          response: "200 with the Organization.",
        },
        {
          id: "update-organization", method: "PATCH", path: "/api/organization", title: "Rename the workspace", scopes: ["organization:manage"], handValidated: true,
          summary: "Changes the workspace's name, slug or both. Needs an admin or owner.",
          body: [
            { name: "name", type: "string", description: "1–100 characters, without control or invisible formatting characters and without leading or trailing spaces. Stored exactly as sent." },
            { name: "slug", type: "string", description: "Up to 64 characters: lowercase letters and digits, in words joined by single hyphens, e.g. `acme-design`." },
          ],
          exampleBody: { name: "Acme Design", slug: "acme-design" },
          response: "200 with `{ organization: Organization }`.",
          notes: [
            "Send a JSON body (`Content-Type: application/json`, up to 4 KiB) with at least one of the two fields and nothing else, and no query string; anything else returns 400.",
            "A slug another workspace has returns 409 `ORGANIZATION_SLUG_TAKEN`.",
            "Allows 10 changes per token and 20 per user every 5 minutes, including attempts whose slug was taken; past that it returns 429 `API_TOKEN_RATE_LIMITED` with `Retry-After`.",
          ],
        },
        {
          id: "delete-organization", method: "DELETE", path: "/api/organization", title: "Delete the workspace", scopes: ["organization:delete"], approval: true,
          summary:
            "Permanently deletes the workspace with its members and invitations. Needs an admin or owner. The token you call it with " +
            "belongs to the workspace, so it's deleted too.",
          response: "204 with no body.",
          notes: [
            "The two checks below run before an approval is requested, and again when the deletion runs.",
            "The workspace must be empty: a storage root, agent, group or share link left in it returns 409 `ORGANIZATION_NOT_EMPTY`.",
            "Filestor must hold complete billing records showing that every subscription has ended. Otherwise, including for workspaces whose billing history is incomplete, it returns 409 `ORGANIZATION_BILLING_UNVERIFIED`.",
            "If members or invitations change after you approve, the deletion doesn't run and returns 409 `ACTION_PROOF_IMPACT_CHANGED`.",
            "Send no body or query string, or it returns 400.",
          ],
        },
        {
          id: "transfer-ownership", method: "POST", path: "/api/organization/transfer-ownership", title: "Transfer ownership", scopes: ["organization:manage"], approval: true,
          summary:
            "Makes another member the owner. Only the owner can, and becomes an admin. Approval in the app replaces the password " +
            "the app asks for.",
          body: [
            { name: "memberId", type: "string", required: true, description: "The new owner's member `id` (from List members), not their user ID." },
            { name: "password", type: "string", description: "Used only in the app. A token request that sends it returns 400 `INVALID_BODY`." },
          ],
          exampleBody: { memberId: "MEMBER_ID" },
          response: "200 with `{ ok: true }`.",
          notes: [
            "A caller who isn't the owner gets 403 and naming yourself gets 400, both before any approval is requested.",
            "A `memberId` that isn't in the workspace returns 404.",
          ],
        },
        {
          id: "check-permissions", method: "POST", path: "/api/organization/permissions/check", title: "Check your role's permissions", scopes: ["organization:read"],
          summary: "Answers whether the token user's workspace role grants every listed action.",
          handValidated: true,
          body: [
            {
              name: "permissions", type: "Record<string, string[]>", required: true,
              description: "Up to 8 resources, each with up to 3 actions, e.g. `{ \"files\": [\"read\", \"write\"] }`. Resources and actions: `files` (read, write), " +
                "`roots` (manage), `users` (manage), `search` (reindex), `organization`, `member` and `team` (create, update, delete), `invitation` (create, cancel). " +
                "The body must hold only this field.",
            },
          ],
          exampleBody: { permissions: { files: ["read", "write"], roots: ["manage"] } },
          response: "200 with `{ organizationId, userId, basis: \"organization-role\", success, error: null }`.",
          notes: [
            "It checks the role only, not the token's scopes, billing or folder access. An unknown resource or action gives `success: false`.",
          ],
        },
      ],
    },
    {
      id: "members",
      title: "Members",
      intro: "Any member can list the workspace's members, including their names and email addresses.",
      endpoints: [
        {
          id: "get-own-member", method: "GET", path: "/api/organization/member", title: "Get your membership", scopes: ["organization:read"],
          summary: "Returns the token user's own membership in the workspace.",
          response: "200 with a Member.",
        },
        {
          id: "get-own-role", method: "GET", path: "/api/organization/member/role", title: "Get your role", scopes: ["organization:read"],
          summary: "Returns the token user's role in the workspace.",
          response: "200 with a MemberRole.",
        },
        {
          id: "list-members", method: "GET", path: "/api/organization/members", title: "List members", scopes: ["members:read"], handValidated: true,
          summary: "Lists the workspace's members, oldest first unless you sort them, with an optional filter.",
          query: [
            pageLimit, pageOffset,
            { name: "sortBy", type: "string", description: "`id`, `organizationId`, `userId`, `role` or `createdAt` (default)." },
            { name: "sortDirection", type: "\"asc\" | \"desc\"", description: "Default `asc`." },
            { name: "filterField", type: "string", description: "One of the `sortBy` fields. The three filter parameters go together." },
            { name: "filterOperator", type: "string", description: "`eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `not_in`, `contains`, `starts_with` or `ends_with`. `createdAt` doesn't take the last three." },
            { name: "filterValue", type: "string", description: "JSON: a string of up to 256 characters, or for `in` and `not_in` an array of 1–100 such strings. A `createdAt` value is a timestamp with a time zone, e.g. `\"2026-11-01T00:00:00Z\"`." },
          ],
          exampleQuery: "filterField=role&filterOperator=eq&filterValue=%22editor%22",
          response: "200 with `{ organizationId, members: Member[], total, limit, offset }`. `total` counts every match.",
          notes: ["An unknown or repeated parameter, or an invalid value, returns 400 `INVALID_QUERY`."],
        },
        {
          id: "get-member-role", method: "GET", path: "/api/organization/members/by-user/{userId}/role", title: "Get a member's role", scopes: ["members:read"],
          summary: "Returns the role of the member with this user ID.",
          pathParams: [{ name: "userId", type: "string", required: true, description: "The member's user ID." }],
          response: "200 with a MemberRole.",
          notes: ["A user who isn't a member of the workspace returns 404 `MEMBER_NOT_FOUND`."],
        },
      ],
    },
    {
      id: "invitations",
      title: "Invitations",
      intro:
        "An invitation lasts 7 days. Its ID is what the invitation link carries, so lists show IDs only to an admin or owner whose " +
        "token also has `invitations:manage`; otherwise `id` is null and `idsWithheld` is true.",
      endpoints: [
        {
          id: "list-invitations", method: "GET", path: "/api/organization/invitations", title: "List invitations", scopes: ["invitations:read"], handValidated: true,
          summary: "Lists every invitation of the workspace, whatever its status, newest first. Any member can call it.",
          query: [pageLimit, pageOffset],
          response: "200 with `{ organizationId, invitations: Invitation[], idsWithheld, total, limit, offset }`.",
        },
        {
          id: "create-invitation", method: "POST", path: "/api/organization/invitations", title: "Invite someone", scopes: ["invitations:manage"], approval: true, handValidated: true,
          summary: "Invites an email address to the workspace and emails them the invitation. Needs an admin or owner; only the owner can invite another owner.",
          body: [
            { name: "email", type: "string", required: true, description: "Up to 254 characters. It's lowercased." },
            { name: "role", type: "\"viewer\" | \"editor\" | \"admin\" | \"owner\"", required: true, description: "The role they join with." },
          ],
          exampleBody: { email: "sam@example.com", role: "editor" },
          response: "201 with `{ invitation: Invitation, emailDelivery: \"sent\" | \"failed\" }`. The invitation exists even when the email failed.",
          notes: [
            "The plan, seat, member and invitation checks below run before an approval is requested, and again when the invitation is created.",
            "A workspace on the Individual plan returns 403 `INVITATIONS_NOT_ON_PLAN`. Per-seat Team subscriptions bill joined members only. Legacy Team plans count members and unexpired invitations toward a 10-seat limit. A full legacy workspace returns 403 `SEAT_LIMIT_REACHED`.",
            "An address that is already a member returns 409 `ALREADY_MEMBER`, and one with an unexpired pending invitation 409 `ALREADY_INVITED`.",
            "Send a JSON body (`Content-Type: application/json`, up to 4 KiB) with exactly `email` and `role`; anything else returns 400 `INVALID_BODY`.",
          ],
        },
        {
          id: "cancel-invitation", method: "POST", path: "/api/organization/invitations/{invitationId}/cancel", title: "Cancel an invitation", scopes: ["invitations:manage"],
          summary: "Cancels a pending invitation. Needs an admin or owner. Send no body.",
          pathParams: [{ name: "invitationId", type: "string", required: true, description: "The invitation's `id`." }],
          response: "200 with `{ invitation: Invitation }`, its `status` now `canceled`.",
          notes: [
            "An unknown ID returns 404 `INVITATION_NOT_FOUND`, and an invitation that isn't pending 409 `INVITATION_NOT_PENDING`.",
            "Allows 20 cancellations per token and 40 per user every 5 minutes; past that it returns 429 `API_TOKEN_RATE_LIMITED` with `Retry-After`.",
          ],
        },
      ],
    },
    {
      id: "plan",
      title: "Plan",
      intro: "A workspace is on the Individual plan (one member) or the Team plan.",
      endpoints: [
        {
          id: "get-plan", method: "GET", path: "/api/organization/plan", title: "Get the plan", scopes: ["workspace:read"],
          summary: "Returns the workspace's plan. Any member can call it.",
          response: "200 with `{ plan: \"individual\" | \"team\" }`.",
        },
        {
          id: "set-plan", method: "PUT", path: "/api/organization/plan", title: "Change the plan", scopes: ["workspace:plan:manage"],
          summary: "Switches between the Individual and Team plans. Only the owner can.",
          body: [{ name: "plan", type: "\"individual\" | \"team\"", required: true, description: "The new plan." }],
          exampleBody: { plan: "team" },
          response: "200 with `{ ok: true, plan }`.",
          notes: [
            "A workspace with a Stripe subscription changes plans through Stripe billing instead: this returns 409.",
            "Switching to Individual while the workspace has other members returns 409 `Remove all teammates before downgrading to Individual.` Pending invitations don't count.",
          ],
        },
      ],
    },
    {
      id: "groups",
      title: "Groups",
      intro:
        "Groups decide what viewers can read on restricted storage roots: a group's grants give its members read access to a whole " +
        "root or to folders in it. They never give write access, and editors, admins and owners can read every root anyway. " +
        "Every group endpoint needs an admin or owner. Group timestamps are milliseconds since the Unix epoch.",
      endpoints: [
        {
          id: "list-groups", method: "GET", path: "/api/groups", title: "List groups", scopes: ["groups:read"],
          summary: "Lists the workspace's groups with their member and grant counts.",
          response: "200 with `Group[]`.",
        },
        {
          id: "create-group", method: "POST", path: "/api/groups", title: "Create a group", scopes: ["groups:manage"],
          summary: "Creates an empty group.",
          body: [{ name: "name", type: "string", required: true, description: "1–100 characters after surrounding spaces are trimmed. Names don't have to be unique." }],
          exampleBody: { name: "Contractors" },
          response: "201 with the Group, without `memberCount` and `aclCount`.",
        },
        {
          id: "delete-group", method: "DELETE", path: "/api/groups/{id}", title: "Delete a group", scopes: ["groups:manage"], approval: true,
          summary: "Deletes a group with its memberships and grants, so its members lose the access it gave them.",
          pathParams: [groupId], response: "200 with `{ ok: true }`.",
        },
        {
          id: "list-group-members", method: "GET", path: "/api/groups/{id}/members", title: "List a group's members", scopes: ["groups:read"],
          summary: "Lists a group's members with their names and email addresses.",
          pathParams: [groupId], response: "200 with `GroupMember[]`.",
        },
        {
          id: "add-group-member", method: "POST", path: "/api/groups/{id}/members", title: "Add a member to a group", scopes: ["groups:manage"], approval: true,
          summary: "Adds a workspace member to a group. Adding someone who is already in it changes nothing.",
          pathParams: [groupId],
          body: [{ name: "userId", type: "string", required: true, description: "The member's user ID. They must be a member of this workspace." }],
          exampleBody: { userId: "USER_ID" },
          response: "200 with `{ ok: true }`.",
          notes: ["A group that isn't in the workspace, or a user who isn't a member, returns 400."],
        },
        {
          id: "remove-group-member", method: "DELETE", path: "/api/groups/{id}/members/{userId}", title: "Remove a member from a group", scopes: ["groups:manage"], approval: true,
          summary: "Removes a user from a group.",
          pathParams: [groupId, { name: "userId", type: "string", required: true, description: "The member's user ID." }],
          response: "200 with `{ ok: true }`.",
          notes: ["A group that isn't in the workspace returns 400."],
        },
        {
          id: "list-group-acl", method: "GET", path: "/api/groups/{id}/acl", title: "List a group's grants", scopes: ["groups:read"],
          summary: "Lists the roots and folders a group can read.",
          pathParams: [groupId], response: "200 with `AclEntry[]`.",
        },
        {
          id: "grant-group-acl", method: "PUT", path: "/api/groups/{id}/acl", title: "Grant a group read access", scopes: ["groups:manage"], approval: true,
          summary:
            "Lets the group's members read a whole root, or a folder and everything under it. A folder grant doesn't include its " +
            "parent folders. Granting the same root and folder again changes nothing; a different folder adds another grant.",
          pathParams: [groupId],
          body: [
            aclRoot,
            { name: "permission", type: "\"viewer\"", description: "The only level, and the default." },
            aclPath,
          ],
          exampleBody: { rootId: "ROOT_ID", path: "team/reports" },
          response: "200 with `{ ok: true }`.",
          notes: [
            "A group or root that isn't in the workspace returns 400, as does a folder inside the reserved `.filestor` folder.",
          ],
        },
        {
          id: "revoke-group-acl", method: "DELETE", path: "/api/groups/{id}/acl", title: "Revoke a group's grant", scopes: ["groups:manage"], approval: true,
          summary:
            "Removes the grant on exactly this root and folder; grants on other folders stay. The folder goes in the JSON body, not the URL.",
          pathParams: [groupId],
          body: [aclRoot, aclPath],
          exampleBody: { rootId: "ROOT_ID", path: "team/reports" },
          response: "200 with `{ ok: true }`, also when there was no such grant.",
          notes: ["A group that isn't in the workspace returns 400."],
        },
      ],
    },
    {
      id: "audit",
      title: "Audit log",
      intro:
        "The audit log records who did what in the workspace: file changes, members and invitations, groups and grants, boards, " +
        "billing and sign-ins. Entries are kept for a retention period that Filestor sets (90 days by default).",
      endpoints: [
        {
          id: "list-audit-log", method: "GET", path: "/api/audit-log", title: "List audit events", scopes: ["audit:read"],
          summary: "Lists the workspace's audit events, newest first. Needs an admin or owner.",
          query: [
            { name: "actor", type: "string", description: "Only events by this user ID." },
            { name: "action", type: "string", description: "Only this action, e.g. `file.upload`, `member.invite.create` or `acl.grant`." },
            { name: "since", type: "string", description: "Only events at or after this time, e.g. `2026-11-01T00:00:00Z`." },
            { name: "before", type: "string", description: "Only events before this time. To page, send the last event's `createdAt`." },
            { name: "beforeId", type: "string", description: "With `before`: the last event's `id`, so events with the same timestamp aren't skipped or repeated." },
            { name: "limit", type: "integer", description: "Page size, 1–500 (default 50). Larger values are lowered to 500." },
          ],
          exampleQuery: "action=file.delete&limit=100",
          response: "200 with `{ rows: AuditEvent[], total }`. `total` counts every event matching `actor`, `action` and `since`, ignoring `before`.",
          notes: ["A `since` or `before` that isn't a date returns 400."],
        },
      ],
    },
  ],
  objects: [
    {
      name: "Organization",
      description: "The workspace. The API calls it an organization.",
      fields: [
        { name: "id", type: "string", description: "The workspace's ID." },
        { name: "name", type: "string", description: "Its display name." },
        { name: "slug", type: "string", description: "Its unique short name." },
        { name: "logo", type: "string | null", description: "Its logo URL, if any." },
        { name: "createdAt", type: "string", description: "ISO 8601 timestamp." },
        { name: "metadata", type: "string | null", description: "Stored settings as raw text, e.g. JSON holding the plan." },
      ],
    },
    {
      name: "Member",
      description: "A person's membership in the workspace.",
      fields: [
        { name: "id", type: "string", description: "The membership's ID (the `memberId` that Transfer ownership takes)." },
        { name: "organizationId", type: "string", description: "The workspace." },
        { name: "userId", type: "string", description: "The member's user ID." },
        { name: "role", type: "string", description: "The stored role." },
        { name: "recognizedRole", type: "\"viewer\" | \"editor\" | \"admin\" | \"owner\" | null", description: "The role, or null if the stored value isn't one of Filestor's four." },
        { name: "createdAt", type: "string", description: "When they joined, ISO 8601." },
        { name: "user", type: "object", description: "`{ id, name, email, image }`." },
      ],
    },
    {
      name: "MemberRole",
      description: "One member's role.",
      fields: [
        { name: "organizationId / userId", type: "string", description: "The workspace and the member's user ID." },
        { name: "role", type: "string", description: "The stored role." },
        { name: "recognizedRole", type: "\"viewer\" | \"editor\" | \"admin\" | \"owner\" | null", description: "As on Member." },
      ],
    },
    {
      name: "Invitation",
      description: "An invitation to join the workspace.",
      fields: [
        { name: "id", type: "string | null", description: "The invitation's ID; null in lists when IDs are withheld." },
        { name: "organizationId", type: "string", description: "The workspace." },
        { name: "email", type: "string", description: "The invited address, lowercased." },
        { name: "role", type: "string | null", description: "The stored role." },
        { name: "recognizedRole", type: "\"viewer\" | \"editor\" | \"admin\" | \"owner\" | null", description: "The role, or null if it isn't one of Filestor's four." },
        { name: "status", type: "string", description: "`pending` until it's accepted or canceled, e.g. `canceled`." },
        { name: "expired", type: "boolean", description: "True for a pending invitation past `expiresAt`." },
        { name: "expiresAt / createdAt", type: "string", description: "ISO 8601 timestamps." },
        { name: "inviterId", type: "string", description: "The user ID of who sent it." },
      ],
    },
    {
      name: "Group",
      description: "A group of workspace members.",
      fields: [
        { name: "id", type: "string", description: "The group's ID." },
        { name: "organizationId", type: "string", description: "The workspace." },
        { name: "name", type: "string", description: "Its name." },
        { name: "createdAt", type: "integer", description: "Milliseconds since the Unix epoch." },
        { name: "memberCount / aclCount", type: "integer", description: "How many members and grants it has. Lists only." },
      ],
    },
    {
      name: "GroupMember",
      description: "A member of a group.",
      fields: [
        { name: "userId", type: "string", description: "The user's ID." },
        { name: "userName / userEmail", type: "string | null", description: "Their name and email address." },
        { name: "createdAt", type: "integer", description: "When they were added, in milliseconds since the Unix epoch." },
      ],
    },
    {
      name: "AclEntry",
      description: "One read grant of a group.",
      fields: [
        { name: "rootId", type: "string", description: "The storage root." },
        { name: "rootName", type: "string | null", description: "The root's name." },
        { name: "path", type: "string", description: "The folder, relative to the root; `\"\"` for the whole root." },
        { name: "permission", type: "\"viewer\"", description: "Always read access." },
        { name: "createdAt", type: "integer", description: "Milliseconds since the Unix epoch." },
      ],
    },
    {
      name: "AuditEvent",
      description: "One entry in the audit log.",
      fields: [
        { name: "id", type: "string", description: "The event's ID." },
        { name: "organizationId", type: "string", description: "The workspace." },
        { name: "actorUserId / actorRole", type: "string | null", description: "Who did it, and their role at the time." },
        { name: "action", type: "string", description: "What happened, e.g. `file.upload` or `group.member_add`." },
        { name: "targetType / targetId", type: "string | null", description: "What it happened to, e.g. `group` and the group's ID." },
        { name: "metadata", type: "object | null", description: "Details that depend on the action. A request made with a token adds `authMethod: \"api_token\"` and its `apiTokenId`." },
        { name: "ipAddress / userAgent", type: "string | null", description: "Where the request came from." },
        { name: "createdAt", type: "string", description: "ISO 8601 timestamp." },
      ],
    },
  ],
};
