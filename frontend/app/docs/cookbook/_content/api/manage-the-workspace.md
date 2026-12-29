---
order: 54
path: /docs/cookbook/api/manage-the-workspace
navTitle: Manage the Workspace
title: Manage the workspace
description: Read and rename the workspace, check your role and the members' roles, read or change the plan, transfer ownership or delete the workspace, and leave or create workspaces.
---

Read and change the token's workspace from a script: its name and slug, who's in it and with which role, its plan, and, after approval in the app, who owns it or whether it exists at all. The same token can also list every workspace you belong to, leave one, or create one. In the app, this is **Settings → Organization**, cards **Team** and **Organizations**.

## Decide first

**Which workspace a call acts on.**

| Endpoints | Act on | Permissions |
| --- | --- | --- |
| `/api/organization…` | The workspace the token was created for. None of them takes a workspace ID. | Workspace permissions, such as `organization:read` |
| `/api/account/organizations…` | Your memberships in every workspace | Account-wide permissions, turned on in the token form with **Enable account-wide permissions for this token** |

**Who can do what.**

| Task | Permission | Role | Approval in the app |
| --- | --- | --- | --- |
| Read the workspace, your membership and role, check your role's permissions | `organization:read` | Any | No |
| List members and read a member's role | `members:read` | Any | No |
| Read the plan | `workspace:read` | Any | No |
| Rename the workspace or change its slug | `organization:manage` | Admin or owner | No |
| Change the plan without Stripe | `workspace:plan:manage` | Owner | No |
| Transfer ownership | `organization:manage` | Owner | Yes |
| Delete the workspace | `organization:delete` | Admin or owner | Yes |
| List your workspaces | `account:organizations:read` | Any | No |
| Create a workspace | `account:organizations:create` | Admin or owner of at least one workspace, or no memberships at all | No |
| Leave a workspace | `account:memberships:manage` | Any | No |

**What a token can't do.** Change a member's role or remove a member: the permission for that can't be given to tokens yet, and the token form shows **Change workspace membership** as **Not available on this server version**. Do it in **Settings → Organization**, card **Team**. Invitations are on [Invite teammates](/docs/cookbook/api/invite-teammates).

**Which plan call.** A workspace with a Stripe subscription changes plans through billing: see [Check billing and the subscription](/docs/cookbook/api/check-billing), step **Change the plan**. `PUT /api/organization/plan` is for a workspace without one, such as on a server without Stripe billing, and answers `409` otherwise.

**Deleting is final.** Deleting the workspace removes it with its members and invitations, and the token you call with is deleted too. It runs only on an empty workspace (no storage root, agent, group or share link) whose subscriptions have all ended, and only after you approve it in the app.

## Before you start

- A token with the permissions for the tasks you'll run, from the table above. See [Create an API token](/docs/cookbook/api/create-a-token) and [Token use cases](/docs/cookbook/api/token-use-cases).
- For transfer and delete: you, or someone with your account, signed in to Filestor to approve. See [Handle approval requests](/docs/cookbook/api/handle-approval-requests).
- `curl` and `jq`.

## Steps

Steps 1 to 6 read and change the workspace and its members, 7 and 8 transfer or delete it, and 9 to 11 act on your memberships in every workspace. Run only the ones you need.

1. **Read the workspace.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/organization"
   ```

   A successful answer is `HTTP 200` with the workspace:

   ```json
   { "id": "…", "name": "Acme Design", "slug": "acme-design", "logo": null, "createdAt": "2026-03-02T14:20:11.000Z", "metadata": "{\"plan\":\"team\"}" }
   ```

2. **Read your membership and role.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/organization/member"
   ```

   A successful answer is `HTTP 200` with your [Member](/docs/api/workspace#object-member) record; `id` is your member ID, and `recognizedRole` is the role Filestor applies:

   ```json
   { "id": "…", "organizationId": "…", "userId": "…", "role": "admin", "recognizedRole": "admin", "createdAt": "…", "user": { "id": "…", "name": "Ada", "email": "ada@example.com", "image": null } }
   ```

   `GET /api/organization/member/role` returns only `{ organizationId, userId, role, recognizedRole }`.

3. **Check what your role allows** before a script tries something:

   ```sh
   curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' \
     -d '{"permissions":{"invitation":["create"],"roots":["manage"]}}' \
     "$FILESTOR_BASE_URL/api/organization/permissions/check"
   ```

   A successful answer is `HTTP 200` with `"success": true` when your role grants every listed action:

   ```json
   { "organizationId": "…", "userId": "…", "basis": "organization-role", "success": true, "error": null }
   ```

   It checks the role only, not the token's permissions, billing or folder access. The resources and actions it knows are in [Check your role's permissions](/docs/api/workspace#check-permissions).

4. **List the members**, up to 100 a page, oldest first:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'limit=100' --data-urlencode 'offset=0' \
     "$FILESTOR_BASE_URL/api/organization/members" \
     | jq -r '.members[] | [.userId, .id, .recognizedRole, .user.email, .user.name] | @tsv'
   ```

   A successful answer is `HTTP 200` with `{ "organizationId", "members": [Member, …], "total", "limit", "offset" }`; `total` counts every match, so page with `offset` while `offset + limit < total`. To filter by role, add the three filter parameters:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'filterField=role' --data-urlencode 'filterOperator=eq' --data-urlencode 'filterValue="admin"' \
     "$FILESTOR_BASE_URL/api/organization/members"
   ```

   `filterValue` is JSON, so a string keeps its quotes. Members can't be filtered by email; filter the list with `jq` as above.

   One member's role, by user ID:

   ```sh
   export USER_ID='<user id>'
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/organization/members/by-user/$USER_ID/role"
   ```

   A successful answer is `HTTP 200` with `{ "organizationId", "userId", "role", "recognizedRole" }`.

5. **Rename the workspace or change its slug.** Send either field or both:

   ```sh
   jq -n --arg name 'Acme Design' --arg slug 'acme-design' '{ name: $name, slug: $slug }' \
     | curl -sS -X PATCH -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H 'Content-Type: application/json' --data-binary @- \
       "$FILESTOR_BASE_URL/api/organization"
   ```

   A successful answer is `HTTP 200` with `{ "organization": { "id", "name", "slug", "logo", "createdAt", "metadata" } }`. The name is 1–100 characters with no leading or trailing spaces; the slug is up to 64 lowercase letters and digits in words joined by single hyphens. A token may make 10 changes, and you 20 across your tokens, every 5 minutes.

6. **Read or change the plan.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/organization/plan"
   ```

   A successful answer is `HTTP 200` with `{ "plan": "team" }` or `{ "plan": "individual" }`. The owner of a workspace without a Stripe subscription can change it:

   ```sh
   curl -sS -X PUT -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' -d '{"plan":"team"}' \
     "$FILESTOR_BASE_URL/api/organization/plan"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true, "plan": "team" }`. Individual is for one person: switching to it while the workspace has other members answers `409`, so remove them first (pending invitations don't count, but nobody can accept one while the workspace is on Individual).

7. **Transfer ownership.** Only the owner can, and becomes an admin. Name the new owner by member `id` (step 4's second column), not user ID:

   ```sh
   jq -n --arg member '<member id>' '{ memberId: $member }' > transfer.json
   curl -sS -o reply.json -w 'HTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' --data-binary @transfer.json \
     "$FILESTOR_BASE_URL/api/organization/transfer-ownership"
   export PROOF_ID=$(jq -r '.actionProof.id' reply.json)
   ```

   The first answer is `HTTP 403` with `"code": "ACTION_REAUTH_REQUIRED"` and an `actionProof`; open its `approvalPath` in Filestor and approve. The approval replaces the password the app asks for, so never send `password` with a token. Then send the same request with the approval request's ID:

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "X-Filestor-Action-Proof: $PROOF_ID" \
     -H 'Content-Type: application/json' --data-binary @transfer.json \
     "$FILESTOR_BASE_URL/api/organization/transfer-ownership"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`. Your token keeps working with an admin's reach; `workspace:plan:manage` no longer works for you.

8. **Delete the workspace.** First remove every storage root, agent, group and share link, and let every subscription end. Then:

   ```sh
   curl -sS -o reply.json -w 'HTTP %{http_code}\n' -X DELETE \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/organization"
   jq . reply.json
   ```

   Filestor checks both conditions before it asks for approval: a `409` here means the workspace can't be deleted yet (see **If something goes wrong**). Otherwise the answer is `HTTP 403` with `ACTION_REAUTH_REQUIRED`; approve it in Filestor, then send the same request with the header:

   ```sh
   export PROOF_ID=$(jq -r '.actionProof.id' reply.json)
   curl -sS -w 'HTTP %{http_code}\n' -X DELETE \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "X-Filestor-Action-Proof: $PROOF_ID" \
     "$FILESTOR_BASE_URL/api/organization"
   ```

   A successful answer is `HTTP 204` with no body. The token is gone with the workspace: every later request with it answers `401`. If members or invitations changed after you approved, nothing is deleted and the answer is `409 ACTION_PROOF_IMPACT_CHANGED`: ask again from the first request.

9. **List your workspaces.** Every workspace you're a member of, oldest first:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/account/organizations" \
     | jq -r '.organizations[] | [.id, .slug, .name] | @tsv'
   ```

   A successful answer is `HTTP 200` with `{ "organizations": [ { "id", "name", "slug", "logo", "createdAt", "metadata" }, … ] }`. It doesn't say your role in each; a token reads roles only in its own workspace.

10. **Leave a workspace.** Leaving deletes every token you have for that workspace; leaving the token's own workspace ends this token too:

    ```sh
    export ORGANIZATION_ID='<workspace id>'
    curl -sS -w 'HTTP %{http_code}\n' -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
      "$FILESTOR_BASE_URL/api/account/organizations/$ORGANIZATION_ID/leave"
    ```

    A successful answer is `HTTP 204` with no body. The only owner can't leave (`409 ORGANIZATION_LAST_OWNER`): transfer ownership first. A token may leave 5 workspaces, and you 10, every 5 minutes.

11. **Create a workspace.** Check the slug, then create it; you become its only owner:

    ```sh
    curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
      -H 'Content-Type: application/json' -d '{"slug":"acme-research"}' \
      "$FILESTOR_BASE_URL/api/account/organization-slugs/check"
    curl -sS -w '\nHTTP %{http_code}\n' -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
      -H 'Content-Type: application/json' -d '{"name":"Acme Research","slug":"acme-research"}' \
      "$FILESTOR_BASE_URL/api/account/organizations"
    ```

    The check answers `HTTP 200` with `{ "available": true }`, and the creation `HTTP 201` with:

    ```json
    { "organization": { "id": "…", "name": "Acme Research", "slug": "acme-research", "logo": null, "createdAt": "…", "metadata": null }, "membership": { "id": "…", "role": "owner", "createdAt": "…" } }
    ```

    The new workspace isn't added to this token. To work in it through the API, create a token for it in the app, picking it under **Choose a workspace** ([Create an API token](/docs/cookbook/api/create-a-token)). On a server with Stripe billing, the new workspace has no subscription yet, and a token can be created for it only once it has one. A token may create 5 workspaces, and you 10, every 5 minutes, counting attempts whose slug was taken.

## Check that it worked

Read the workspace again (step 1) after a rename, and list your workspaces (step 9) after leaving or creating one. After a transfer, `GET /api/organization/members/by-user/$USER_ID/role` shows the new owner as `owner`, and your own role (step 2) is `admin`. After a deletion, the workspace is missing from step 9 for every member, and the token answers `401`. The audit log records `organization.update` and `member.ownership_transfer` ([Export the audit log](/docs/cookbook/api/export-the-audit-log)).

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `403 ACTION_REAUTH_REQUIRED` | The transfer or deletion is waiting for approval (expected on the first request) | Approve it and send it again with `X-Filestor-Action-Proof` |
| `409 ORGANIZATION_SLUG_TAKEN` | Another workspace has the slug | Choose another; check it first with the slug check |
| `409 ORGANIZATION_NOT_EMPTY` | A storage root, agent, group or share link is left | Remove them, then ask to delete again |
| `409 ORGANIZATION_BILLING_UNVERIFIED` | Filestor can't show from its records that every subscription has ended | Cancel the subscription and wait for it to end; see [Check billing and the subscription](/docs/cookbook/api/check-billing) |
| `409 ACTION_PROOF_IMPACT_CHANGED` | Members or invitations changed after you approved the deletion | Nothing was deleted; start again |
| `409` on `PUT /api/organization/plan` | The workspace has a Stripe subscription | Change the plan through billing |
| `409` `Remove all teammates before downgrading to Individual.` | You asked for Individual while the workspace has other members | Remove them in **Settings → Organization** first |
| `403` on `PUT /api/organization/plan` or a transfer | You aren't the owner | Ask the owner |
| `400` on a transfer | You named yourself, or sent `password` (`INVALID_BODY`) | Name another member; drop `password` |
| `404` on a transfer | The `memberId` isn't a member of this workspace | Use a member `id` from step 4 |
| `404 MEMBER_NOT_FOUND` | The user isn't a member of this workspace | Check the user ID |
| `404 MEMBERSHIP_NOT_FOUND` | You aren't a member of the workspace you tried to leave | Check the ID in step 9 |
| `409 ORGANIZATION_LAST_OWNER` | You're the workspace's only owner | Transfer ownership first |
| `403 ORGANIZATION_CREATE_FORBIDDEN` | You aren't an admin or owner of any workspace | Ask an admin to create it, or to promote you |
| `403 FORBIDDEN` | Your role can't make this change | Ask an admin or owner |
| `400 INVALID_BODY` or `INVALID_QUERY` | The body isn't exactly the fields the call takes, a value breaks its rules, or a query was sent where none is taken | Fix the request |
| `429 API_TOKEN_RATE_LIMITED` | Too many changes of this kind | Wait `Retry-After` seconds |
| `403 INSUFFICIENT_SCOPE` | The token lacks the permission in the table above | Create a token with it |

Errors about the approval itself are on [Handle approval requests](/docs/cookbook/api/handle-approval-requests).

## Next

- [Invite teammates](/docs/cookbook/api/invite-teammates)
- [Groups and folder access](/docs/cookbook/api/groups-and-folder-access)
- User Guide: [Permissions](/docs/permissions)
