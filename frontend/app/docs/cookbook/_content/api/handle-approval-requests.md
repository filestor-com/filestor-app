---
order: 4
path: /docs/cookbook/api/handle-approval-requests
navTitle: Handle Approval Requests
title: Handle requests that need approval in the app
description: Run a high-impact API call that you must approve in Filestor first, wait for your approval from a script, and send the call again so it runs once.
---

A few high-impact API calls run only after you, the token's owner, approve them in Filestor. The first call changes nothing: it answers `403 ACTION_REAUTH_REQUIRED` and opens an approval request. You review the request in the app on **Review token action**, verify that it's you, and choose **Approve this action once**. The script then sends the same call again with the request's ID, and the call runs once. Open requests are listed in the app under **Settings → Account**, card **Token action requests**.

## Decide first

**Which calls need approval.** In the [API reference](/docs/api) they're marked **Needs approval in the app**. In the Files and sharing recipes, they are:

| Call | `operationId` (shown as **Operation** in the app) | Recipe |
| --- | --- | --- |
| [Create a root](/docs/api/storage#create-root) | `roots.create` | [Connect a bucket](/docs/cookbook/api/connect-storage) |
| [Change who can read a root](/docs/api/storage#set-read-mode) | `roots.updateReadMode` | [Connect a bucket](/docs/cookbook/api/connect-storage) |
| [Turn bucket versioning on or off](/docs/api/storage#set-versioning) | `roots.updateVersioning` | [Connect a bucket](/docs/cookbook/api/connect-storage) |
| [Delete a root](/docs/api/storage#delete-root) | `roots.delete` | [Connect a bucket](/docs/cookbook/api/connect-storage) |
| [Set your handle](/docs/api/sharing#set-handle) | `publish.handle.update` | [Publish notes](/docs/cookbook/api/publish-notes) |
| [Set or clear your custom domain](/docs/api/sharing#set-domain) | `publish.domain.update` | [Publish notes](/docs/cookbook/api/publish-notes) |

Creating and deleting agents, setting an agent's tunnel, changing groups and their folder grants, inviting people, transferring ownership and deleting the workspace need approval too; see the [Agents](/docs/api/agents) and [Workspace](/docs/api/workspace) reference.

**Who approves.** Only you, signed in to Filestor as the user who owns the token. Nobody else can approve for you, not even a workspace owner. So a job that runs unattended can't make these calls on its own: you have to be at the app within the time limits below.

**How long each stage lasts.** The request's `expiresAt` is the deadline of its current state:

| State | What's happening | Deadline (`expiresAt`) |
| --- | --- | --- |
| `pending` | Waiting for you to open it and start verifying | 10 minutes after the first call |
| `approving` | You started verifying in the app | 25 minutes after the first call |
| `approved` | You approved it; waiting for the script to send the call again | 5 minutes after you verified, and never later than 25 minutes after the first call |

After that the request ends in one of these states, and can't be approved or used any more:

| State | Meaning |
| --- | --- |
| `redeemed` | The script sent the call again and the approval was used. This doesn't say whether the call succeeded. |
| `denied` | You denied it in the app. |
| `canceled` | The script canceled it. |
| `expired` | A deadline passed. |
| `invalid` | The request no longer matches what you reviewed, for example because what a delete would remove has changed. |

**What one approval covers.** Exactly one call: the same token, method and path, and the same body. Keep the body in a file or variable so you can send it again unchanged; a call to create a root includes its secret access key, so send it again too. For some calls the approval also covers the state you reviewed:

| Call | Also covered | If it changes before the call runs |
| --- | --- | --- |
| Delete a root | The root's group folder grants, share links and published pages, which the delete removes | The call doesn't run; start over |
| Set your handle | Your current handle | The call doesn't run; start over |
| Set or clear your custom domain | Your current domain and its verification | The call doesn't run; start over |

**Running the script twice.** While a request is open, sending the same call again without the approval header returns the same request, with the same `id`, instead of opening a new one. You can have at most 5 open requests per token, and 10 across all your tokens.

## Before you start

- A token with the permission the call itself needs, and the role it needs: see [Create an API token](/docs/cookbook/api/create-a-token) and [Token use cases](/docs/cookbook/api/token-use-cases). Checking and canceling a request needs no permission.
- Your Filestor sign-in, and your password, linked Google account or two-factor code: approving asks you to verify again.
- `curl` and `jq`.

## Steps

The steps use [Change who can read a root](/docs/api/storage#set-read-mode) as the example. It needs `roots:manage` and a workspace owner or admin. Any call that needs approval works the same way.

1. **Send the call.** Keep the body in a file, and save the answer:

   ```sh
   export ROOT_ID='<root id>'
   jq -n '{readMode: "restricted"}' > body.json
   curl -sS -o response.json -w 'HTTP %{http_code}\n' -X PATCH \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
     --data-binary @body.json "$FILESTOR_BASE_URL/api/roots/$ROOT_ID"
   jq . response.json
   ```

   The answer is `HTTP 403` with the approval request in `actionProof`. Nothing has changed yet:

   ```json
   {
     "error": "Fresh human authentication is required",
     "code": "ACTION_REAUTH_REQUIRED",
     "actionProof": {
       "id": "…",
       "state": "pending",
       "operationId": "roots.updateReadMode",
       "expiresAt": "2026-11-25T10:20:00.000Z",
       "approvalPath": "/account/approvals/…"
     }
   }
   ```

   Keep the request's ID, and print the link to approve it. `approvalPath` is a path on `https://www.filestor.com`:

   ```sh
   export PROOF_ID=$(jq -r '.actionProof.id' response.json)
   echo "Approve at https://www.filestor.com$(jq -r '.actionProof.approvalPath' response.json)"
   ```

2. **Approve it in the app.** Open the link, or open **Settings → Account**, find **Token action requests**, and choose the request (listed as its `operationId` and ID). Sign in as the token's owner if the page asks you to (**Sign in as the token owner**).

   The page **Review token action** shows the **Operation**, the **Request public ID**, the **Workspace**, the **Requesting token**, the **Current deadline**, the **State** and what the call will change. Check that it's the call you just made, then:

   1. Choose **Continue with this request**, then **Start fresh verification**.
   2. Verify with **Verify password** or **Verify with Google**, then **Verify code** if you use two-factor sign-in.
   3. Choose **Approve this action once**.

   Approving doesn't run the call; the script does, in step 4. If you didn't make this call, choose **Deny** instead. To also stop the token, tick **Also revoke this token** and choose **Deny and revoke this token**.

3. **Wait for the decision.** Check the request until it leaves `pending` and `approving`:

   ```sh
   while :; do
     STATE=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       "$FILESTOR_BASE_URL/api/token/action-proofs/$PROOF_ID" | jq -r '.state')
     echo "$STATE"
     case $STATE in
       pending|approving) sleep 10 ;;
       *) break ;;
     esac
   done
   ```

   Each check answers `HTTP 200` with the request:

   ```json
   {
     "id": "…",
     "state": "approved",
     "operationId": "roots.updateReadMode",
     "expiresAt": "2026-11-25T10:16:31.000Z",
     "approvalPath": "/account/approvals/…"
   }
   ```

   | Final state | What to do |
   | --- | --- |
   | `approved` | Go to step 4 before `expiresAt`. |
   | `denied` | Stop. The call won't run. |
   | `expired` | Start again from step 1; a new call opens a new request. |
   | `canceled`, `invalid` | Start again from step 1 if you still need the change. |

4. **Send the call again with the approval.** Send the same method, path and body, with the request's ID in the `X-Filestor-Action-Proof` header:

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
     -H "X-Filestor-Action-Proof: $PROOF_ID" \
     --data-binary @body.json "$FILESTOR_BASE_URL/api/roots/$ROOT_ID"
   ```

   The call runs and answers as it normally does, here `HTTP 200`:

   ```json
   { "ok": true, "readMode": "restricted" }
   ```

   The approval is now used up. Sending the call again with the same ID answers `403 ACTION_REAUTH_REQUIRED` with `"state": "redeemed"` and doesn't run it again.

**To withdraw a request** you no longer need, before or after approving it, cancel it:

```sh
curl -sS -w '\nHTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  "$FILESTOR_BASE_URL/api/token/action-proofs/$PROOF_ID"
```

A successful answer is `HTTP 204` with no body, and the request's state becomes `canceled`. Canceling a request that has already ended also answers `204` and changes nothing.

## Check that it worked

The request's state is `redeemed`:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/token/action-proofs/$PROOF_ID" | jq -r '.state'
```

`redeemed` means only that the approval was used. Check the change itself; for the example, the root's `readMode` (this needs `roots:read`):

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots" \
  | jq --arg id "$ROOT_ID" '.[] | select(.id == $id) | .readMode'
```

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `403 ACTION_REAUTH_REQUIRED` with `"state": "pending"` or `"approving"` on step 4 | You haven't approved it yet | Approve it (step 2) and wait (step 3) |
| `403 ACTION_REAUTH_REQUIRED` with `"state": "invalid"` and every other `actionProof` field `null` | The header's ID is unknown or belongs to another token, or the method, path or body differs from the approved call, or what you reviewed has changed | Send exactly the approved call with the same token. If step 3's check also says `invalid`, start again from step 1 |
| `403 ACTION_REAUTH_REQUIRED` with `"state": "expired"`, `"denied"`, `"canceled"` or `"redeemed"` | The request has ended | Send the call without the header to open a new request |
| `403 FORBIDDEN` on step 4 | Your role no longer allows the call. The request stays `approved` until its deadline | Ask a workspace owner or admin |
| `409 ACTION_PROOF_IMPACT_CHANGED` on step 4 | What the call would change changed after you approved it. Nothing ran, and the approval is used up | Start again from step 1 |
| `429 ACTION_PROOF_LIMITED` | Too many open requests (5 per token, 10 across your tokens), or too many new ones | Cancel the ones you don't need, and wait the seconds in `Retry-After` |
| `404 ACTION_PROOF_NOT_FOUND` on step 3 or the cancel | No such request, or another token's | Use the token that made the call, and the `id` it got back |
| `400 ACTION_PROOF_INVALID_INPUT` | You sent a query string or a body to the check or cancel call | Send neither |
| `401 INVALID_API_TOKEN` | The token expired or was revoked, for example with **Deny and revoke this token** | Create a new token: [Create an API token](/docs/cookbook/api/create-a-token) |
| `503 ACTION_PROOF_UNAVAILABLE` | The request couldn't be checked | Try again later |

In the app, **Approve this action once** appears only after you verify, and stops working when the verification or the request's deadline passes. Choose **Read request status** to reload the page, and start over from step 1 if the request has expired.

## Next

- [Connect a bucket as a storage root](/docs/cookbook/api/connect-storage): creating, restricting and deleting roots.
- [Publish notes](/docs/cookbook/api/publish-notes): changing your handle and custom domain.
