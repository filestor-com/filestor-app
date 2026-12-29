---
order: 50
path: /docs/cookbook/api/invite-teammates
navTitle: Invite Teammates
title: Invite teammates to the workspace
description: Check the workspace's seats and invitations, invite someone with a role after approving it in the app, and cancel invitations you no longer need.
---

Invite people to the token's workspace from a script, such as an onboarding job, and clean up invitations nobody accepted. Each invitation needs a person to approve it in Filestor first, so this is for scripts a person watches, not for unattended runs. In the app, members and invitations are in **Settings → Organization**, card **Team**, where **Invite member** opens the same form.

## Decide first

**Whether the workspace can take another person.** Invitations are a Team plan feature:

| Plan | Inviting |
| --- | --- |
| Individual | Not available: every invitation answers `403 INVITATIONS_NOT_ON_PLAN`, and an invitation sent earlier on Team can't be accepted (`409`) until the workspace is back on Team. An owner or admin upgrades in [Check billing and the subscription](/docs/cookbook/api/check-billing). |
| Team (per seat) | Each joined member, including the owner, costs $11 per month before tax. Pending invitations are free. |
| Team (legacy) | 10 seats. A seat is a member or a `pending` invitation that hasn't expired. When all 10 are taken, inviting answers `403 SEAT_LIMIT_REACHED`. |

An expired invitation can't be accepted and holds no seat. To invite the same person again, invite their address again; you can cancel the expired invitation to tidy the list.

**Which role.** The invitation carries the role the person joins with. Who can invite into which role:

| Your role | Can invite as |
| --- | --- |
| Viewer or editor | Nobody: inviting needs an admin or owner (`403 FORBIDDEN`) |
| Admin | `viewer`, `editor` or `admin` |
| Owner | Also `owner` |

What each role can do is in the User Guide: [Permissions](/docs/permissions).

**Approval.** Every invitation waits for a person to approve it in Filestor, and only then is created and emailed. Plan for one approval per invitation. How approval works is on [Handle approval requests](/docs/cookbook/api/handle-approval-requests). Canceling an invitation needs no approval.

**What a token can't do.** A token can't change a member's role or remove a member: the permission for that can't be given to tokens yet, and the token form shows **Change workspace membership** as **Not available on this server version**. Do that in **Settings → Organization**, card **Team**.

## Before you start

- A token with `invitations:read` and `invitations:manage`, plus `members:read` and `workspace:read` for the seat check in step 1. See [Create an API token](/docs/cookbook/api/create-a-token).
- An admin or owner role in the workspace. With a lower role, or a token without `invitations:manage`, the invitation list hides every `id` (`null`) and says `"idsWithheld": true`.
- You, or someone with your account, signed in to Filestor to approve each invitation.
- `curl` and `jq`.

## Steps

1. **Check the plan and membership.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/organization/plan"
   ```

   A successful answer is `HTTP 200` with `{ "plan": "team" }` or `{ "plan": "individual" }`.

   Both Team prices return the same plan name. Check your invoices for the pricing model. Only legacy plans count pending invitations against the limit. The invitation list is paged by `limit` (up to 100) and `offset`, newest first, and holds every invitation whatever its status, so the loop pages through all of them:

   ```sh
   members=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/organization/members?limit=1" | jq '.total')

   : > invitations.ndjson
   offset=0
   while :; do
     page=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       --data-urlencode 'limit=100' --data-urlencode "offset=$offset" \
       "$FILESTOR_BASE_URL/api/organization/invitations")
     total=$(jq -e '.total' <<<"$page") || { echo "$page" >&2; break; }
     jq -c '.invitations[]' <<<"$page" >> invitations.ndjson
     offset=$((offset + 100))
     [ "$offset" -ge "$total" ] && break
   done

   pending=$(jq -s '[.[] | select(.status == "pending" and (.expired | not))] | length' invitations.ndjson)
   echo "$members members, $pending pending invitations"
   ```

   Each invitation page is `HTTP 200` with:

   ```json
   {
     "organizationId": "…",
     "invitations": [
       { "id": "…", "email": "sam@example.com", "role": "editor", "recognizedRole": "editor", "status": "pending", "expired": false, "expiresAt": "2026-12-02T10:31:07.000Z", "createdAt": "2026-11-25T10:31:07.000Z", "inviterId": "…", … }
     ],
     "idsWithheld": false,
     "total": 3,
     "limit": 100,
     "offset": 0
   }
   ```

   To see the pending invitations that have expired (they hold no seat, and their addresses can be invited again):

   ```sh
   jq -r 'select(.status == "pending" and .expired) | [.id, .email, .expiresAt] | @tsv' invitations.ndjson
   ```

2. **Ask to invite.** Save the body to a file, because the request after approval must be the same:

   ```sh
   jq -n --arg email 'sam@example.com' --arg role 'editor' '{ email: $email, role: $role }' > invite.json
   curl -sS -o invite-reply.json -w 'HTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' \
     --data-binary @invite.json \
     "$FILESTOR_BASE_URL/api/organization/invitations"
   jq . invite-reply.json
   ```

   The first answer is `HTTP 403` with `ACTION_REAUTH_REQUIRED` and an approval request; nothing is created yet:

   ```json
   {
     "error": "Fresh human authentication is required",
     "code": "ACTION_REAUTH_REQUIRED",
     "actionProof": { "id": "…", "state": "pending", "operationId": "organization.invitations.create", "expiresAt": "…", "approvalPath": "/account/approvals/…" }
   }
   ```

   Filestor checks the plan, the seats, the role and whether the address is already a member or invited before it asks for approval, so a `403` or `409` with another code here means the invitation can't be created; see **If something goes wrong**.

3. **Approve it in Filestor.** Open the `approvalPath` in Filestor while signed in, check the address and role, and approve. [Handle approval requests](/docs/cookbook/api/handle-approval-requests) covers where to approve, how long you have, and how to check or cancel the request from the script.

4. **Send the invitation.** Send the same request again with the approval request's ID:

   ```sh
   export PROOF_ID=$(jq -r '.actionProof.id' invite-reply.json)
   curl -sS -o invite-reply.json -w 'HTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "X-Filestor-Action-Proof: $PROOF_ID" \
     -H 'Content-Type: application/json' \
     --data-binary @invite.json \
     "$FILESTOR_BASE_URL/api/organization/invitations"
   jq . invite-reply.json
   ```

   A successful answer is `HTTP 201` with the invitation, including its `id`, and whether the email went out:

   ```json
   {
     "invitation": { "id": "…", "email": "sam@example.com", "role": "editor", "recognizedRole": "editor", "status": "pending", "expired": false, "expiresAt": "2026-12-02T10:31:07.000Z", … },
     "emailDelivery": "sent"
   }
   ```

   The invitation lasts 7 days. With `"emailDelivery": "failed"` the invitation exists but no email went out, and there's no way to send the email again: cancel the invitation (step 5) and invite again.

   The checks in step 2 run again now, so something that changed in between, such as the last seat being taken, still refuses the invitation.

5. **Cancel an invitation** that nobody needs any more, or an expired one you've sent again. Take its `id` from the list in step 1:

   ```sh
   export INVITATION_ID='<invitation id>'
   curl -sS -w '\nHTTP %{http_code}\n' -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/organization/invitations/$INVITATION_ID/cancel"
   ```

   Send no body. A successful answer is `HTTP 200` with the invitation, its `status` now `canceled`:

   ```json
   { "invitation": { "id": "…", "email": "sam@example.com", "status": "canceled", … } }
   ```

   A token may cancel 20 invitations, and you 40 across your tokens, every 5 minutes.

## Check that it worked

List the invitations as in step 1: the new one is `pending` with the role you chose, and a canceled one is `canceled`. In the app, a pending invitation shows in **Settings → Organization**, card **Team**, as **Invitation pending**. Once the person accepts, they appear in the members list (`GET /api/organization/members`) and the invitation is no longer `pending`. The audit log records `member.invite.create` and `member.invite.cancel`; see [Export the audit log](/docs/cookbook/api/export-the-audit-log).

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `403 ACTION_REAUTH_REQUIRED` | The invitation is waiting for approval (expected on the first request) | Approve it and send it again, as in steps 3 and 4 |
| `403 INVITATIONS_NOT_ON_PLAN` | The workspace is on the Individual plan | Upgrade to Team first |
| `403 SEAT_LIMIT_REACHED` | Members and unexpired pending invitations fill the 10 legacy seats | Cancel unneeded invitations, or remove a member in the app |
| `403 FORBIDDEN` | Your role can't invite, or you're an admin inviting an `owner` | Ask an admin, or the owner for an `owner` invitation |
| `409 ALREADY_MEMBER` | The address belongs to a member | Nothing to do |
| `409 ALREADY_INVITED` | The address has a pending invitation that hasn't expired | Wait for it, or cancel it and invite again |
| `400 INVALID_BODY` | The body isn't exactly `{ email, role }` as JSON, the address isn't valid, or the role isn't one of the four | Fix the body |
| `404 INVITATION_NOT_FOUND` | No invitation in this workspace has that ID | Check the ID in the list |
| `409 INVITATION_NOT_PENDING` | The invitation was already accepted or canceled | Nothing to cancel |
| `429 API_TOKEN_RATE_LIMITED` | Too many cancellations | Wait `Retry-After` seconds |
| `403 INSUFFICIENT_SCOPE` | The token lacks the permission the call names | Create a token with it |
| `503 ORGANIZATION_INVITATIONS_UNAVAILABLE` | Filestor couldn't complete the operation | List the invitations to see whether it took effect, then retry |

Errors about the approval itself, such as an approval that expired, are on [Handle approval requests](/docs/cookbook/api/handle-approval-requests).

## Next

- [Groups and folder access](/docs/cookbook/api/groups-and-folder-access): give new viewers read access to folders.
- [Manage the workspace](/docs/cookbook/api/manage-the-workspace): members, roles and the workspace's settings.
