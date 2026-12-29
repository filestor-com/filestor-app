---
order: 51
path: /docs/cookbook/api/groups-and-folder-access
navTitle: Groups and Folder Access
title: Give a group read access to folders
description: Create a group, add and remove members, grant and revoke its read access to a storage root or folder, and delete it.
---

Groups decide what viewers can read on a restricted storage root: you put members in a group and grant the group read access to a whole root or to folders in it. This page does that from a script. In the app, groups are in **Settings → Organization**, card **Groups**, where **Add group** creates one and **Grant access** adds a root or folder.

## Decide first

**Whether a group is what you need.** A grant only ever gives read access, and only changes something for viewers on restricted roots:

| Who | On an `open` root | On a `restricted` root |
| --- | --- | --- |
| Viewer | Reads everything | Reads only what their groups are granted |
| Editor, admin or owner | Reads and writes by role | Reads and writes by role; grants change nothing |

A root's `readMode` is in `GET /api/roots`; changing it is [Change who can read a root](/docs/api/storage#set-read-mode). To let someone write, change their role in the app instead.

**Whole root or folder.** A grant on a folder covers it and everything under it, but not its parent folders. Send `path` as the folder relative to the root, such as `team/reports`, or leave it out for the whole root. A group can hold several grants; granting the same root and folder again changes nothing.

**Approval for every change of access.** Creating a group and reading groups need no approval. Adding or removing a member, granting or revoking a grant, and deleting a group each need a person to approve them in Filestor before they run: a script that creates a group with three members and two folders asks for five approvals. How approval works is on [Handle approval requests](/docs/cookbook/api/handle-approval-requests).

## Before you start

- A token with `groups:read` and `groups:manage`, plus `members:read` to find user IDs and `roots:read` to find root IDs. See [Create an API token](/docs/cookbook/api/create-a-token).
- An admin or owner role in the workspace: every group endpoint needs one.
- An active subscription: while it has lapsed, group requests answer `402 SUBSCRIPTION_REQUIRED`.
- You, or someone with your account, signed in to Filestor to approve the changes.
- `curl` and `jq`.

## Steps

1. **Create the group.** Names are 1–100 characters and don't have to be unique:

   ```sh
   export GROUP_ID=$(curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' -d '{"name":"Contractors"}' \
     "$FILESTOR_BASE_URL/api/groups" | jq -r '.id')
   echo "$GROUP_ID"
   ```

   A successful answer is `HTTP 201` with the group; `createdAt` is milliseconds since the Unix epoch:

   ```json
   { "id": "…", "organizationId": "…", "name": "Contractors", "createdAt": 1764066667118 }
   ```

   To use an existing group instead, find it in `GET /api/groups`, which lists every group with its `memberCount` and `aclCount`.

2. **Find the member's user ID.** Groups take user IDs, not email addresses. The person must already be a member of the workspace:

   ```sh
   export USER_ID=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/organization/members?limit=100" \
     | jq -r --arg email 'sam@example.com' '.members[] | select(.user.email == $email) | .userId')
   echo "$USER_ID"
   ```

   An empty result means no member has that address on the first 100 members; page with `offset` for larger workspaces, or invite them first ([Invite teammates](/docs/cookbook/api/invite-teammates)).

3. **Ask to add the member.** Save the body, since the request after approval must be the same:

   ```sh
   jq -n --arg user "$USER_ID" '{ userId: $user }' > add-member.json
   curl -sS -o reply.json -w 'HTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' --data-binary @add-member.json \
     "$FILESTOR_BASE_URL/api/groups/$GROUP_ID/members"
   export PROOF_ID=$(jq -r '.actionProof.id' reply.json)
   ```

   The first answer is `HTTP 403` with `"code": "ACTION_REAUTH_REQUIRED"` and an `actionProof` whose `approvalPath` you open in Filestor to approve. Nothing has changed yet.

4. **Approve it and send it again** with the approval request's ID:

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "X-Filestor-Action-Proof: $PROOF_ID" \
     -H 'Content-Type: application/json' --data-binary @add-member.json \
     "$FILESTOR_BASE_URL/api/groups/$GROUP_ID/members"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`. Adding someone who is already in the group also answers this and changes nothing.

   Every later step that says **(approval)** works the same way: send it, approve the request, then send the same command again with `-H "X-Filestor-Action-Proof: $PROOF_ID"` added, taking `PROOF_ID` from the first answer.

5. **Grant the group a folder (approval).** Find the root's ID, then grant a folder in it:

   ```sh
   export ROOT_ID=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots" \
     | jq -r --arg name 'Team Files' '.[] | select(.name == $name) | .id')
   jq -n --arg root "$ROOT_ID" --arg path 'team/reports' '{ rootId: $root, path: $path }' > grant.json
   curl -sS -o reply.json -w 'HTTP %{http_code}\n' -X PUT \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' --data-binary @grant.json \
     "$FILESTOR_BASE_URL/api/groups/$GROUP_ID/acl"
   export PROOF_ID=$(jq -r '.actionProof.id' reply.json)
   ```

   After approval, the same command with the `X-Filestor-Action-Proof` header answers `HTTP 200` with `{ "ok": true }`. For the whole root, leave `path` out of `grant.json`. Leading, trailing and repeated slashes in `path` are removed; `..` and the reserved `.filestor` folder are refused.

6. **List the group's members and grants.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/groups/$GROUP_ID/members"
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/groups/$GROUP_ID/acl"
   ```

   Successful answers are `HTTP 200` with the members and the grants:

   ```json
   [ { "userId": "…", "userName": "Sam", "userEmail": "sam@example.com", "createdAt": 1764066790551 } ]
   ```

   ```json
   [ { "rootId": "…", "rootName": "Team Files", "path": "team/reports", "permission": "viewer", "createdAt": 1764066802274 } ]
   ```

   A grant on the whole root has `"path": ""`.

7. **Revoke a grant (approval).** The root and folder go in a JSON body, and must match the grant exactly; grants on other folders stay:

   ```sh
   jq -n --arg root "$ROOT_ID" --arg path 'team/reports' '{ rootId: $root, path: $path }' > revoke.json
   curl -sS -o reply.json -w 'HTTP %{http_code}\n' -X DELETE \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' --data-binary @revoke.json \
     "$FILESTOR_BASE_URL/api/groups/$GROUP_ID/acl"
   export PROOF_ID=$(jq -r '.actionProof.id' reply.json)
   ```

   After approval, the same command with the header answers `HTTP 200` with `{ "ok": true }`, also when there was no such grant. Use the `path` exactly as step 6 lists it.

8. **Remove a member (approval).**

   ```sh
   curl -sS -o reply.json -w 'HTTP %{http_code}\n' -X DELETE \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/groups/$GROUP_ID/members/$USER_ID"
   export PROOF_ID=$(jq -r '.actionProof.id' reply.json)
   ```

   After approval, the same command with the header answers `HTTP 200` with `{ "ok": true }`. They keep their workspace membership; they lose only what this group gave them.

9. **Delete the group (approval)** when nobody needs it. Its memberships and grants go with it, so its members lose the access it gave them:

   ```sh
   curl -sS -o reply.json -w 'HTTP %{http_code}\n' -X DELETE \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/groups/$GROUP_ID"
   export PROOF_ID=$(jq -r '.actionProof.id' reply.json)
   ```

   After approval, the same command with the header answers `HTTP 200` with `{ "ok": true }`.

## Check that it worked

Step 6 shows the group's members and grants as you left them, and `GET /api/groups` shows its `memberCount` and `aclCount`. A viewer in the group can now read the granted folders of a restricted root. The audit log records `group.create`, `group.member_add`, `group.member_remove`, `acl.grant`, `acl.revoke` and `group.delete`; see [Export the audit log](/docs/cookbook/api/export-the-audit-log).

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `403 ACTION_REAUTH_REQUIRED` | The change is waiting for approval (expected on the first request) | Approve it and send it again with `X-Filestor-Action-Proof` |
| `400` `Group not found in this organization` | The group ID isn't one of this workspace's groups | Check it in `GET /api/groups` |
| `400` `User is not a member of this organization` | The user ID isn't a member of the workspace | Check it in step 2, or invite them first |
| `400` `Root not found in this organization` | The root ID isn't one of this workspace's roots | Check it in `GET /api/roots` |
| `400` about `path` | The folder has a `..` segment or is inside `.filestor` | Use a plain folder path relative to the root |
| `400` `Group name is required` or `Group name is too long (max 100 chars)` | The name is blank or longer than 100 characters | Fix the name |
| `403 FORBIDDEN` | Your role isn't admin or owner | Ask an admin |
| `403 INSUFFICIENT_SCOPE` | The token lacks `groups:read` or `groups:manage` | Create a token with it |
| `402 SUBSCRIPTION_REQUIRED` | The workspace's subscription has lapsed | Fix billing: [Check billing and the subscription](/docs/cookbook/api/check-billing) |

Errors about the approval itself are on [Handle approval requests](/docs/cookbook/api/handle-approval-requests).

## Next

- [Invite teammates](/docs/cookbook/api/invite-teammates): add people to the workspace before you add them to groups.
- User Guide: [Permissions](/docs/permissions).
