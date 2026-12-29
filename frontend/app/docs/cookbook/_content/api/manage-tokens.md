---
order: 5
path: /docs/cookbook/api/manage-tokens
navTitle: Manage Tokens
title: Manage your API tokens and sessions
description: List your API tokens across workspaces, find unused or expiring ones, rename or revoke them, and sign out your browser sessions from a script.
---

Keep your API tokens tidy from a script: list every token you have in every workspace, find the ones nobody uses or that are about to expire, rename them so their names say where they run, and revoke the ones you no longer need. The same token can also sign out your browser sessions. In the app, tokens are in **Settings → Account**, card **API tokens**; creating a token is only possible there, see [Create an API token](/docs/cookbook/api/create-a-token).

## Decide first

**Which permissions the cleanup token needs.** A token can always read and revoke itself, with no permission. Everything else on this page acts on your account across every workspace, so it needs account-wide permissions, which you turn on in the token form with **Enable account-wide permissions for this token**:

| Job | Permissions |
| --- | --- |
| A token that checks or revokes only itself | None |
| List your tokens and find stale ones | `account:tokens:read` |
| Rename tokens | `account:tokens:rename` |
| Revoke tokens | `account:tokens:revoke` |
| List your browser sessions | `account:sessions:read` |
| Sign out browser sessions | `account:sessions:revoke` |

Any workspace role can give a token these; they never reach anyone else's tokens or sessions.

**What counts as stale.** Every token in the list carries enough to decide:

| Field | Tells you |
| --- | --- |
| `revokedAt` | Set when the token was revoked. Revoked tokens stay in the list. |
| `expiresAt` | When it stops working. Expired tokens also stay in the list. A token can't be extended: create a new one in the app. |
| `lastUsedAt` | When the token last authenticated a request; the app shows it as **Last recorded use**. It's recorded after each request the token is allowed to make, at most once a minute, so it can lag by up to a minute. `null` means no use is recorded: the token hasn't been used since Filestor started recording use. |
| `organizationId` | The workspace the token works in. The list covers every workspace you belong to. |

**Revoke or let it expire.** Revoking takes effect at once and can't be undone; the token answers `401` from then on. Letting a token expire needs nothing from you. Revoke a token that leaked, or one whose job is gone.

**Tokens and sessions are separate.** Signing out browser sessions never revokes an API token, and revoking a token never signs anyone out of the app.

## Before you start

- A token with the permissions you chose above. See [Create an API token](/docs/cookbook/api/create-a-token) and [Token use cases](/docs/cookbook/api/token-use-cases).
- The `FILESTOR_BASE_URL` and `FILESTOR_API_TOKEN` exports from [Create an API token](/docs/cookbook/api/create-a-token), step **Set the exports**.
- `curl` and `jq`.

## Steps

1. **Check the token you're using.** `GET /api/token/self` needs no permission and returns the calling token's metadata:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/token/self"
   ```

   A successful answer is `HTTP 200` with a [Token](/docs/api/account#object-token):

   ```json
   {
     "id": "Qm3x…",
     "formatVersion": 1,
     "name": "token-cleanup",
     "organizationId": "…",
     "memberId": "…",
     "scopes": ["account:tokens:read", "account:tokens:revoke"],
     "createdAt": "2026-11-20T09:14:02.118Z",
     "expiresAt": "2026-12-20T09:14:02.118Z",
     "revokedAt": null,
     "lastUsedAt": "2026-11-24T16:02:51.004Z"
   }
   ```

   `lastUsedAt` is the use recorded before this request: a request's own use is recorded after it's answered.

   Keep its ID, so the cleanup never revokes the token it runs with:

   ```sh
   export SELF_TOKEN_ID=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/token/self" | jq -r '.id')
   ```

2. **List all your tokens.** The list is paged: up to 100 a page, ordered by workspace, then creation time. This loop follows `nextCursor` until it's `null` and writes one token per line to `tokens.ndjson`:

   ```sh
   : > tokens.ndjson
   cursor=''
   while :; do
     if [ -z "$cursor" ]; then
       page=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         --data-urlencode 'limit=100' "$FILESTOR_BASE_URL/api/token/owned")
     else
       page=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         --data-urlencode 'limit=100' --data-urlencode "cursor=$cursor" "$FILESTOR_BASE_URL/api/token/owned")
     fi
     jq -e '.items' >/dev/null <<<"$page" || { echo "$page" >&2; break; }
     jq -c '.items[]' <<<"$page" >> tokens.ndjson
     cursor=$(jq -r '.nextCursor // empty' <<<"$page")
     [ -z "$cursor" ] && break
   done
   wc -l tokens.ndjson
   ```

   Each page is `HTTP 200` with `{ "items": [Token, …], "nextCursor": "…" }`; the last page has `"nextCursor": null`. Don't send an empty `cursor`: leave it out for the first page.

3. **Find unused and expiring tokens.** This lists the active tokens (not revoked, not expired) that expire within 7 days or haven't been used for 30 days. A token with no recorded use counts from its creation time. Change the two numbers to suit you:

   ```sh
   jq -r --arg self "$SELF_TOKEN_ID" '
     def ts: .[0:19] + "Z" | fromdateiso8601;
     select(.revokedAt == null and (.expiresAt | ts) > now and .id != $self)
     | select((.expiresAt | ts) < now + 7*86400 or ((.lastUsedAt // .createdAt) | ts) < now - 30*86400)
     | [.id, .name, .organizationId, (.lastUsedAt // "no use recorded"), .expiresAt] | @tsv
   ' tokens.ndjson
   ```

   Each line is the token's ID, name, workspace, last recorded use and expiry. To see a workspace's name for an `organizationId`, list your workspaces as in [Manage the workspace](/docs/cookbook/api/manage-the-workspace), step **List your workspaces** (that needs `account:organizations:read`).

4. **Rename a token** whose name doesn't say where it runs. Only the name changes; its permissions, workspace and expiry stay:

   ```sh
   export TOKEN_ID='<token id>'
   jq -n --arg name 'ci-boards (GitHub Actions)' '{ name: $name }' \
     | curl -sS -X PATCH -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H 'Content-Type: application/json' --data-binary @- \
       "$FILESTOR_BASE_URL/api/token/owned/$TOKEN_ID"
   ```

   A successful answer is `HTTP 200` with the token and its new `name`. The name is 1–80 characters after surrounding spaces are trimmed, and the body must be exactly `{ "name": … }`.

5. **Revoke a token.** Revoking can't be undone:

   ```sh
   export TOKEN_ID='<token id>'
   curl -sS -w 'HTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/token/owned/$TOKEN_ID"
   ```

   A successful answer is `HTTP 204` with no body. Revoking a token that's already revoked also answers `204` and keeps its original `revokedAt`, so it's safe to send again. To revoke the token you're calling with, use `DELETE /api/token/self` instead, as in [Create an API token](/docs/cookbook/api/create-a-token), section **If something goes wrong**.

6. **Sign out your browser sessions.** List where you're signed in to the app, newest first:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/account/sessions" \
     | jq -r '.sessions[] | [.id, .createdAt, .expiresAt, (.userAgent // "unknown browser")] | @tsv'
   ```

   A successful answer is `HTTP 200` with `{ "sessions": [ { "id", "createdAt", "updatedAt", "expiresAt", "userAgent" }, … ] }`. A token isn't a session, so none is marked as the current one; use `userAgent` and `createdAt` to tell them apart.

   Sign out one session:

   ```sh
   export SESSION_ID='<session id>'
   curl -sS -w 'HTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/account/sessions/$SESSION_ID"
   ```

   Or sign out everywhere, keeping one session you name with `except` (leave `except` out to sign out every session, including the browser you're reading this in):

   ```sh
   export KEEP_SESSION_ID='<session id to keep>'
   curl -sS -w 'HTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/account/sessions?except=$KEEP_SESSION_ID"
   ```

   A successful answer to each is `HTTP 204` with no body.

## Check that it worked

Run step 2 again. A revoked token now has a `revokedAt`, and a renamed one its new `name`; **Settings → Account → API tokens** shows the same. A call with a revoked token answers `401 INVALID_API_TOKEN`. After signing out, the sessions list no longer has those sessions, and those browsers are signed out of the app.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `403 INSUFFICIENT_SCOPE` | The token is missing the account permission for that call | Create a token with it and with **Enable account-wide permissions for this token** turned on |
| `401 INVALID_API_TOKEN` | The token you're calling with is expired or revoked, perhaps by your own cleanup, or you left its workspace | Use another token; check that the script skips `SELF_TOKEN_ID` |
| `404 API_TOKEN_NOT_FOUND` | No token of yours has that ID. Someone else's token answers the same | Check the ID against step 2 |
| `400 API_TOKEN_INVALID_INPUT` | An unknown query parameter, a `limit` outside 1–100, an empty or malformed `cursor`, a rename body other than `{ "name" }` or without `Content-Type: application/json`, or a body on a revoke | Fix the request; for a list, start again without `cursor` |
| `503 API_TOKEN_STORAGE_UNAVAILABLE` | Filestor couldn't confirm the operation | List the tokens again to see whether it took effect, then retry if not |
| `404 ACCOUNT_SESSION_NOT_FOUND` | The session is unknown, expired or someone else's. With `except`, the session to keep isn't one of yours, and nothing was signed out | List the sessions again and use an ID from the list |
| `400 ACCOUNT_SESSION_INVALID_INPUT` | A body, a query string on the list or single sign-out, or a parameter other than one `except` | Send the request without it |
| `503 ACCOUNT_SESSION_UNAVAILABLE` | Filestor couldn't complete the session operation | List the sessions and retry |

## Next

- [Create an API token](/docs/cookbook/api/create-a-token): replace a token you revoked or that expired.
- [API reference: Account and tokens](/docs/api/account#tokens): every token endpoint and field.
