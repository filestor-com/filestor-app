---
order: 16
path: /docs/cookbook/api/archive-issues
navTitle: Archive Issues
title: Archive and restore issues
description: Archive an issue to take it off the board, restore it, and archive every done issue closed before a date in one script.
---

Archive issues that are finished or no longer relevant, so the board shows current work, and restore one when it matters again. A script can clear out a board's old **Done** column in one pass. In the app, the issue's page has **Archive** and **Restore**, and the board's filter **Show archived** shows archived issues.

## Decide first

**What archiving does.**

| | An archived issue |
| --- | --- |
| On the board and in lists | Hidden, unless a list asks with `archived=true` |
| Reading it, its comments and activity by ID | Still works |
| Changing it, commenting, uploading images | Refused with `409 BOARD_ISSUE_ARCHIVED` until it's restored |
| Its key and number | Kept; restoring brings it back as it was, in the same state |
| Board limits | Still counts toward the 10,000 issues per board |

Archiving isn't deleting: there is no call that deletes an issue. To remove a whole board's content, delete the board in the app ([Create a board](/docs/cookbook/api/create-a-board)).

**Which issues to archive in bulk.** Pick them with the list filters of [Report on a board](/docs/cookbook/api/report-on-a-board). `closedSince` selects issues closed on or after a date; for those closed *before* a date, list the closed issues and compare their `stateChangedAt` yourself, as in step 3. An issue created directly in **Done** and never moved has `stateChangedAt` `null`: there's no date to compare, so the script below leaves it alone.

## Before you start

- A token with `boards:read` and `boards:write`: the **Board agent** template, with the **editor** role or higher. See [Create an API token](/docs/cookbook/api/create-a-token).
- The board's ID: [Create a board](/docs/cookbook/api/create-a-board), step 3, and for one issue its ID: [Update issues](/docs/cookbook/api/update-issues), step 1.
- `curl`, `jq` and `uuidgen`.

Archiving and restoring each need an `Idempotency-Key` holding a new UUID. If an answer is lost, run only the `curl` command again, in the same shell, so it reuses the key: see [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key).

## Steps

1. **Archive an issue.** Send its current `revisions.archive` as `expectedArchiveRev`, as for any revision ([Update issues](/docs/cookbook/api/update-issues)):

   ```sh
   export ARCHIVE_REV=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" | jq -r .revisions.archive)
   export ARCHIVE_KEY=$(uuidgen)
   jq -n --arg rev "$ARCHIVE_REV" '{ expectedArchiveRev: $rev }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $ARCHIVE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/archive"
   ```

   A successful answer is `HTTP 200` with the issue, `archivedAt` set and `revisions.archive` one higher:

   ```json
   { "key": "WEB-30", "state": "done", "archivedAt": "2026-11-25T02:32:00.258Z", "revisions": { "archive": "2", … }, … }
   ```

   Archiving an issue that is already archived also answers `200` and changes nothing; the revision isn't checked then.

2. **Restore it.** The same call on `/restore`, with the revision read again, since archiving changed it:

   ```sh
   export ARCHIVE_REV=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" | jq -r .revisions.archive)
   export RESTORE_KEY=$(uuidgen)
   jq -n --arg rev "$ARCHIVE_REV" '{ expectedArchiveRev: $rev }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $RESTORE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/restore"
   ```

   A successful answer is `HTTP 200` with the issue, `archivedAt` back to `null`, in the state it had. Restoring an issue that isn't archived answers `200` and changes nothing. If someone archived or restored it after you read the revision, the answer is `409 BOARD_FIELD_CONFLICT` with the current `archivedAt` and revision in `conflict.fields.archive`.

3. **Archive every done issue closed before a date.** The script lists the board's done issues, keeps those whose state changed before the date, and archives each with its own key:

   ```sh
   #!/usr/bin/env bash
   # Archive the board's done issues closed before BEFORE (YYYY-MM-DD).
   set -euo pipefail
   : "${FILESTOR_BASE_URL:?}" "${FILESTOR_API_TOKEN:?}" "${BOARD_ID:?}"
   BEFORE=${BEFORE:-2026-10-01}

   # Collect first, then archive, so the list doesn't change under the cursor.
   TODO=$(mktemp)
   cursor=''
   while :; do
     page=$(curl -sS --fail-with-body -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       --data-urlencode 'state=done' --data-urlencode 'limit=100' \
       ${cursor:+--data-urlencode "cursor=$cursor"} \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues")
     jq -r --arg before "$BEFORE" \
       '.items[] | select((.stateChangedAt != null and .stateChangedAt < $before)) | "\(.id) \(.key)"' <<<"$page" >>"$TODO"
     cursor=$(jq -r '.nextCursor // empty' <<<"$page")
     [ -n "$cursor" ] || break
   done
   echo "$(wc -l <"$TODO") issues to archive"

   while read -r ISSUE_ID KEY; do
     # Check again just before archiving: someone may have reopened it since.
     ARCHIVE_REV=$(curl -sS --fail-with-body -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" \
       | jq -r --arg before "$BEFORE" \
         'select(.state == "done" and .archivedAt == null and (.stateChangedAt != null and .stateChangedAt < $before)) | .revisions.archive') || ARCHIVE_REV=''
     if [ -z "$ARCHIVE_REV" ]; then echo "skipped $KEY: changed since"; continue; fi
     jq -n --arg rev "$ARCHIVE_REV" '{ expectedArchiveRev: $rev }' \
       | curl -sS --fail-with-body -o /dev/null -X POST \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Idempotency-Key: $(uuidgen)" \
         -H 'Filestor-Client: archive-done/1.0' \
         -H 'Content-Type: application/json' \
         --data-binary @- \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/archive" \
       && echo "archived $KEY" || echo "skipped $KEY"
   done <"$TODO"
   rm -f "$TODO"
   ```

   It prints a line per issue. An issue created directly in **Done** has no `stateChangedAt`, so there's no date to compare, and the script leaves it alone. Each issue is read again just before it's archived, and skipped if it's no longer a done issue closed before the date. That check narrows the window but can't close it: archiving checks only the archive revision, not the state, so an issue reopened in the moment between the check and the archive is still archived. Run the script when people aren't reopening old issues, or restore any you archived by mistake (step 2). An issue archived and restored in the meantime is skipped with `409 BOARD_FIELD_CONFLICT`. If the script stops halfway, run it again: archived issues are no longer listed, so it picks up the rest. To archive canceled issues too, use `state=done,canceled`.

## Check that it worked

Count the done issues closed before the date that are still on the board:

```sh
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  --data-urlencode 'state=done' --data-urlencode 'limit=100' \
  "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
  | jq --arg before 2026-10-01 '[.items[] | select((.stateChangedAt != null and .stateChangedAt < $before))] | length'
```

After the script, it's `0` (check further pages if the board has more than 100 done issues). The archived ones are listed with `archived=true`, each with `archivedAt` set, and each has an `archived` row in its activity.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `409 BOARD_FIELD_CONFLICT` | The issue was archived or restored since you read `revisions.archive`; `conflict.fields.archive` has the current state | Read the issue again and decide |
| `409 BOARD_ARCHIVED` | The whole board is archived | Restore the board first: [Create a board](/docs/cookbook/api/create-a-board), step 5 |
| `409 BOARD_ISSUE_ARCHIVED` | You tried to change an archived issue | Restore it first (step 2) |
| `400 BOARD_INVALID_INPUT` | `expectedArchiveRev` isn't a revision, such as `"0"` | Send the value of `revisions.archive` |
| `404 BOARD_ISSUE_NOT_FOUND` | The issue ID is wrong | Look it up again |
| `403 BOARD_FORBIDDEN` | Your role is viewer | Ask an admin for the editor role |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:write` | Create a token with the **Board agent** template |
| `400 BOARD_IDEMPOTENCY_KEY_REQUIRED`, `409 IDEMPOTENCY_KEY_REUSED` | The key is missing or not a UUID, or was used for another issue | See [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key) |

## Next

- [Report on a board](/docs/cookbook/api/report-on-a-board)
