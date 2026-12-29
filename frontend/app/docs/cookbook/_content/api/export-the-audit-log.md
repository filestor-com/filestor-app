---
order: 52
path: /docs/cookbook/api/export-the-audit-log
navTitle: Export the Audit Log
title: Export the audit log
description: Page through the workspace's audit log, filter it by time, person or action, and write it to a CSV file.
---

Copy the workspace's audit log out of Filestor, for a compliance archive or a SIEM, or to answer "who deleted this file?". The log records file changes, members and invitations, groups and grants, boards, billing and sign-ins. In the app, it's **Settings → Audit log**, where **Filter:** narrows it to one action.

## Decide first

**How far back.** Filestor keeps audit events for a retention period it sets, 90 days by default, and deletes older ones. To keep a longer history, export on a schedule and keep the files; step 4 shows how to fetch only what's new since the last run.

**Which events.** Filters combine; leave them out for everything:

| Filter | Keeps | Example |
| --- | --- | --- |
| `since` | Events at or after this time | `2026-11-01T00:00:00Z` |
| `before` | Events before this time (also how you page) | `2026-11-25T00:00:00Z` |
| `actor` | Events by this user ID | A `userId` from `GET /api/organization/members` |
| `action` | One action, matched exactly | `file.delete` |

Some actions you can filter on:

| Area | Actions |
| --- | --- |
| Files | `file.upload`, `file.create`, `file.update`, `file.rename`, `file.move`, `file.copy`, `file.delete`, `file.restore`, `file.undelete` |
| Members | `member.invite.create`, `member.invite.cancel`, `member.remove`, `member.role_change`, `member.ownership_transfer` |
| Groups | `group.create`, `group.delete`, `group.member_add`, `group.member_remove`, `acl.grant`, `acl.revoke` |
| Sharing | `share.create`, `share.revoke`, `publish.create`, `publish.revoke` |
| Billing | `billing.cancel`, `billing.reactivate`, `billing.plan_change`, `billing.portal_open` |
| Sign-in | `auth.sign_in`, `auth.sign_in_failed`, `auth.sign_out` |

To filter on several actions, export without `action` and filter the file, as in step 3.

**What `total` means.** Every page carries `total`: the number of events matching `actor`, `action` and `since`, ignoring `before`. It's the size of the whole export, the same on every page, not what's left. Stop paging when a page comes back with fewer events than you asked for, not by counting against `total`.

## Before you start

- A token with `audit:read`. See [Create an API token](/docs/cookbook/api/create-a-token).
- An admin or owner role in the workspace.
- An active subscription: while it has lapsed, the audit log answers `402 SUBSCRIPTION_REQUIRED`.
- `curl` and `jq`.

## Steps

1. **Read the newest events.** Events come newest first, 50 by default and up to 500 a page:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'limit=5' "$FILESTOR_BASE_URL/api/audit-log"
   ```

   A successful answer is `HTTP 200` with the events in `rows` and the `total`:

   ```json
   {
     "rows": [
       {
         "id": "…",
         "organizationId": "…",
         "actorUserId": "…",
         "actorRole": "admin",
         "action": "file.delete",
         "targetType": "file",
         "targetId": "…",
         "metadata": { "authMethod": "api_token", "apiTokenId": "…", … },
         "ipAddress": "203.0.113.7",
         "userAgent": "curl/8.5.0",
         "createdAt": "2026-11-25T10:02:44.512Z"
       }
     ],
     "total": 1842
   }
   ```

   `metadata` depends on the action. A request made with an API token adds `"authMethod": "api_token"` and the token's `apiTokenId`, so you can tell what a script did from what a person did. Each field is described in [AuditEvent](/docs/api/workspace#object-auditevent).

2. **Page through the whole log.** Set the start of the window, then fetch 500 events at a time. Each next page asks for events `before` the last event's `createdAt`, with `beforeId` set to its `id` so events that share a timestamp are neither skipped nor repeated:

   ```sh
   export SINCE='2026-11-01T00:00:00Z'
   : > audit.ndjson
   before='' before_id=''
   while :; do
     if [ -z "$before" ]; then
       page=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         --data-urlencode 'limit=500' --data-urlencode "since=$SINCE" \
         "$FILESTOR_BASE_URL/api/audit-log")
     else
       page=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         --data-urlencode 'limit=500' --data-urlencode "since=$SINCE" \
         --data-urlencode "before=$before" --data-urlencode "beforeId=$before_id" \
         "$FILESTOR_BASE_URL/api/audit-log")
     fi
     count=$(jq -e '.rows | arrays | length' <<<"$page") || { echo "$page" >&2; break; }
     jq -c '.rows[]' <<<"$page" >> audit.ndjson
     [ "$count" -lt 500 ] && break
     before=$(jq -r '.rows[-1].createdAt' <<<"$page")
     before_id=$(jq -r '.rows[-1].id' <<<"$page")
   done
   wc -l audit.ndjson
   ```

   Add `--data-urlencode 'actor=<user id>'` or `--data-urlencode 'action=file.delete'` to both requests to export only those events. Events recorded while the loop runs are newer than the first page, so they aren't in this export; the next run picks them up.

3. **Write the CSV.** One row per event, oldest first, with a header row. `@csv` quotes every text field, so commas and quotes in values are safe:

   ```sh
   {
     echo 'createdAt,action,actorUserId,actorRole,targetType,targetId,authMethod,apiTokenId,ipAddress,userAgent,id'
     jq -r -s 'sort_by(.createdAt, .id)[]
       | [.createdAt, .action, .actorUserId, .actorRole, .targetType, .targetId,
          (.metadata.authMethod // ""), (.metadata.apiTokenId // ""), .ipAddress, .userAgent, .id]
       | @csv' audit.ndjson
   } > audit.csv
   ```

   To keep several actions, filter before the CSV, for example `jq -c 'select(.action | startswith("member."))' audit.ndjson`. To keep the full `metadata`, add `(.metadata | tojson)` as a column.

4. **Next time, fetch only what's new.** Once an export has finished, start the next one's window at the newest event you have. (For an export that stopped partway, see **If something goes wrong**.) `since` includes events at that exact time, so the first one repeats; drop events whose `id` you already have:

   ```sh
   export SINCE=$(jq -r -s 'max_by(.createdAt).createdAt' audit.ndjson)
   echo "$SINCE"
   ```

   Then run step 2 into a new file, and merge without duplicates:

   ```sh
   jq -c -s 'unique_by(.id)[]' audit.ndjson audit-new.ndjson > audit-merged.ndjson
   ```

## Check that it worked

The number of lines in `audit.ndjson` (or data rows in `audit.csv`) equals the `total` of the first page in step 2, unless Filestor pruned events past retention while the export ran. The newest and oldest events in the file match the first and last events in **Settings → Audit log** for the same window.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400` `Invalid since date` or `Invalid before date` | The value isn't a date | Use an ISO 8601 time, such as `2026-11-01T00:00:00Z` |
| `403 FORBIDDEN` | Your role isn't admin or owner | Ask an admin or owner to run the export |
| `403 INSUFFICIENT_SCOPE` | The token lacks `audit:read` | Create a token with it |
| `402 SUBSCRIPTION_REQUIRED` | The workspace's subscription has lapsed | Fix billing: [Check billing and the subscription](/docs/cookbook/api/check-billing) |
| `401 INVALID_API_TOKEN` | The token expired or was revoked during a long export | Create a new token and run step 2 again from the start, with the same `SINCE` as before, into a new file. Don't use step 4's `SINCE` for this: pages go from newest to oldest, so the newest event you have says nothing about the older pages still missing. Merge the files without duplicates as in step 4. |
| An empty `rows` on the first page | No event matches the filters, or they're older than the retention period | Widen the window or drop a filter |

A `limit` above 500 is lowered to 500, and one below 1 is raised to 1, so a page size outside that range doesn't fail; the loop in step 2 assumes 500.

## Next

- [API reference: List audit events](/docs/api/workspace#list-audit-log).
- [Manage your API tokens and sessions](/docs/cookbook/api/manage-tokens): find which token an `apiTokenId` belongs to.
