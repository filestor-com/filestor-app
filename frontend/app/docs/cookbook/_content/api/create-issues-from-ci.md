---
order: 11
path: /docs/cookbook/api/create-issues-from-ci
navTitle: Create Issues from CI
title: Create board issues from a script or CI
description: File a board issue when a CI job or script fails, without duplicates, comment on the open issue when it fails again, and resend safely when an answer is lost.
---

Have a CI job, a cron script or a monitor file an issue on a board when something fails: a title, a description with the details, a priority, an assignee and a due date. When the same thing fails again while the issue is still open, the job comments on that issue instead of filing another one. This page also owns the rules for resending a board write with the same `Idempotency-Key`, which every other recipe links to. In the app, the issues appear on the board like any other, marked as work done through the API.

## Decide first

**What makes two failures the same.** The job needs something to recognize its own issue by. The simplest is a fixed title per kind of failure, such as `Nightly build fails on main`: the job searches for an open issue with exactly that title before it files one.

| An issue with that title is… | The job |
| --- | --- |
| Not on the board, or only `done` or `canceled` | Files a new issue |
| Open: `backlog`, `todo` or `in_progress` | Comments on it with the new run |
| Archived | Doesn't see it, so files a new issue |

**How duplicates are avoided.** Two things work together:

| Protection | What it covers |
| --- | --- |
| Search before creating (step 2) | Separate runs: a later run finds the issue an earlier run filed |
| One `Idempotency-Key` per run and write (step 1) | One run sending the same write twice, after a lost answer or from a rerun: the resend replays the first answer, so a run never files two issues or posts two comments |

Two runs that fail at the same moment can both find nothing and both file an issue; a key can't prevent that, since they are different runs. If that matters, run the job one at a time.

**Which fields to set.**

| Field | Values | Default |
| --- | --- | --- |
| `title` | One line, 1–240 characters | Required |
| `description` | Markdown, up to 64 KiB | Empty |
| `state` | `backlog`, `todo`, `in_progress`, `done`, `canceled` | `todo` |
| `priority` | `0` None, `1` Urgent, `2` High, `3` Medium, `4` Low | `0` |
| `assigneeMemberId` | A member who can be assigned on the board | Unassigned |
| `dueDate` | `YYYY-MM-DD` | None |

A new issue goes to the end of its state's column.

**How the job shows up.** Everything the token does is recorded as you, through the API. Send a `Filestor-Client: name/version` header, such as `nightly-ci/1.0`, so the records say which tool did the work: the name is a lowercase letter followed by up to 31 lowercase letters, digits or hyphens, and the version up to 32 letters, digits, dots, `+` or `-`. The API returns the label as sent in a comment's and an activity row's `clientLabel` and in the issue's `lastWork.client`, or `unknown` when it's missing or malformed. The app and the board's activity feed show a display name instead: **Claude Code**, **Codex**, **Filestor CLI** or **MCP** for those tools, and **API** for any other, such as your job.

## Before you start

- A token with `boards:read` and `boards:write`: the **Board agent** template. Your role must be **editor**, admin or owner. Give the job its own token, stored as a CI secret. See [Create an API token](/docs/cookbook/api/create-a-token).
- The board's ID: [Create a board](/docs/cookbook/api/create-a-board), step 3.
- To assign the issue, the assignee's member ID (step 1).
- `curl` 7.76 or later, `jq`, and `uuidgen` from util-linux (on macOS, see step 1).

## Steps

1. **Set up the job.** In CI, export the token from a secret, then the board and the run:

   ```sh
   export FILESTOR_BASE_URL=https://app.filestor.com
   export FILESTOR_API_TOKEN="$FILESTOR_CI_TOKEN" # from your CI's secret store
   export BOARD_ID='<board id>'
   export RUN_URL='https://ci.example.com/runs/1234'   # this run's address
   export CREATE_KEY=$(uuidgen --sha1 --namespace @url --name "$RUN_URL#create")
   export COMMENT_KEY=$(uuidgen --sha1 --namespace @url --name "$RUN_URL#comment")
   ```

   The two keys are UUIDs derived from the run's address, so every attempt of the same run gets the same keys, and a retried job can't file twice. On macOS, whose `uuidgen` can't derive one, use `python3 -c 'import sys, uuid; print(uuid.uuid5(uuid.NAMESPACE_URL, sys.argv[1]))' "$RUN_URL#create"`.

   To assign the issue, find the member by name among those who can be assigned:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'q=Ada' "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/assignees"
   ```

   A successful answer is `HTTP 200` with the matching members:

   ```json
   { "items": [{ "memberId": "…", "name": "Ada" }], "nextCursor": null }
   ```

   ```sh
   export ASSIGNEE_ID='<memberId>'
   ```

2. **Look for an open issue with the title.**

   ```sh
   export TITLE='Nightly build fails on main'
   ISSUE_ID='' cursor=''
   while :; do
     page=$(curl -sS --fail-with-body -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       --data-urlencode "q=$TITLE" \
       --data-urlencode 'state=backlog,todo,in_progress' \
       --data-urlencode 'limit=100' \
       ${cursor:+--data-urlencode "cursor=$cursor"} \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues") \
       || { echo "The search failed: $page" >&2; ISSUE_ID=search-failed; break; }
     ISSUE_ID=$(jq -r --arg title "$TITLE" 'first(.items[] | select(.title == $title) | .id) // empty' <<<"$page")
     cursor=$(jq -r '.nextCursor // empty' <<<"$page")
     [ -z "$ISSUE_ID" ] && [ -n "$cursor" ] || break
   done
   export ISSUE_ID
   echo "${ISSUE_ID:-none}"
   ```

   `q` finds issues whose title or description contains every word of it, so it also finds issues that merely mention those words; the `jq` filter keeps only an exact title. The results are in board order, not by how well they match, so the loop reads every page (`nextCursor`) until it finds the title. Archived issues aren't searched. An empty `ISSUE_ID` means there is no open issue: go to step 3. `search-failed` means the search answered an error, printed above: fix it and search again, and don't file the issue meanwhile, or you may file a duplicate. Otherwise go to step 4.

3. **File the issue.**

   ```sh
   jq -n --arg title "$TITLE" --arg run "$RUN_URL" --arg assignee "$ASSIGNEE_ID" \
     '{ title: $title,
        description: ("The nightly build failed.\n\nRun: " + $run),
        state: "todo", priority: 2, assigneeMemberId: $assignee, dueDate: "2026-12-04" }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $CREATE_KEY" \
       -H 'Filestor-Client: nightly-ci/1.0' \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues"
   ```

   Leave out `assigneeMemberId` or `dueDate` to file it unassigned or without a date. A successful answer is `HTTP 201` with the new issue. Its `key` is what people call it; its `id` is what later calls take; `lastWork` records the job:

   ```json
   {
     "id": "…",
     "boardId": "…",
     "number": "36",
     "key": "WEB-36",
     "title": "Nightly build fails on main",
     "description": "The nightly build failed.\n\nRun: https://ci.example.com/runs/1234",
     "state": "todo",
     "priority": 2,
     "assignee": { "memberId": "…", "name": "Ada" },
     "assigneeUnavailable": false,
     "dueDate": "2026-12-04",
     "archivedAt": null,
     "createdAt": "2026-11-25T02:26:44.991Z",
     "lastWork": { "at": "2026-11-25T02:26:44.991Z", "by": { "userId": "…", "name": "Ada" }, "origin": "token", "client": "nightly-ci/1.0" },
     "openQuestion": null,
     "source": null,
     "pullRequests": null,
     "revisions": { "title": "1", "description": "1", "state": "1", "priority": "1", "assignee": "1", "dueDate": "1", "order": "1", "archive": "1" },
     …
   }
   ```

4. **Or comment on the open issue.**

   ```sh
   jq -n --arg run "$RUN_URL" '{ body: ("Failed again: " + $run) }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $COMMENT_KEY" \
       -H 'Filestor-Client: nightly-ci/1.0' \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   ```

   A successful answer is `HTTP 201` with the comment, its `clientLabel` the job's label. More on comments is in [Comment on issues](/docs/cookbook/api/comment-on-issues).

5. **Put it together.** A script for the job's failure step, with steps 2–4 in one place. `--fail-with-body` makes `curl`, and with `pipefail` the script, fail on an error answer and print it:

   ```sh
   #!/usr/bin/env bash
   # File a board issue for a failed run, or comment on the open one.
   set -euo pipefail
   : "${FILESTOR_BASE_URL:?}" "${FILESTOR_API_TOKEN:?}" "${BOARD_ID:?}" "${RUN_URL:?}"
   TITLE='Nightly build fails on main'
   CREATE_KEY=$(uuidgen --sha1 --namespace @url --name "$RUN_URL#create")
   COMMENT_KEY=$(uuidgen --sha1 --namespace @url --name "$RUN_URL#comment")

   api() {
     curl -sS --fail-with-body -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H 'Filestor-Client: nightly-ci/1.0' "$@"
   }

   # The open issue with exactly this title, from every page of the search.
   find_issue() {
     local cursor='' page id
     while :; do
       # Inside $( ), set -e doesn't stop on a failure, so each step checks.
       page=$(api -G --data-urlencode "q=$TITLE" --data-urlencode 'state=backlog,todo,in_progress' \
         --data-urlencode 'limit=100' ${cursor:+--data-urlencode "cursor=$cursor"} \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues") || return 1
       id=$(jq -er --arg title "$TITLE" 'first(.items[] | select(.title == $title) | .id) // ""' <<<"$page") || return 1
       if [ -n "$id" ]; then echo "$id"; return 0; fi
       cursor=$(jq -er '.nextCursor // ""' <<<"$page") || return 1
       [ -n "$cursor" ] || return 0
     done
   }

   # A failed search must stop the job: treating it as "no issue" would file a duplicate.
   ISSUE_ID=$(find_issue) || { echo "Searching for the open issue failed" >&2; exit 1; }

   if [ -z "$ISSUE_ID" ]; then
     jq -n --arg title "$TITLE" --arg run "$RUN_URL" \
       '{ title: $title, description: ("The nightly build failed.\n\nRun: " + $run), priority: 2 }' \
       | api -X POST -H "Idempotency-Key: $CREATE_KEY" -H 'Content-Type: application/json' \
           --data-binary @- "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
       | jq -r '"Filed \(.key)"'
   else
     jq -n --arg run "$RUN_URL" '{ body: ("Failed again: " + $run) }' \
       | api -X POST -H "Idempotency-Key: $COMMENT_KEY" -H 'Content-Type: application/json' \
           --data-binary @- "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments" \
       | jq -r '"Commented on the open issue"'
   fi
   ```

   Run again for the same `RUN_URL`, as a CI rerun does, the script never files a second issue: the search finds the one it filed and comments on it once, and further reruns replay that comment instead of adding another.

### When to resend with the same key

Every board write except deleting an image (creating, changing, moving, archiving or restoring an issue, commenting, marking a question answered, uploading an image, and the board and GitHub writes) needs an `Idempotency-Key` header holding a UUID. The key makes a resend safe: for 24 hours, a request sent again with the same key and the same body doesn't run again. It answers with the first answer's status, the header `idempotency-replayed: true` (which `curl -i` shows), and the resource as it is now, which may include changes made since. After 24 hours the key is forgotten, and the same request runs as a new one.

A change and its key are saved together, so when an answer is lost you can't tell whether the change happened, but you don't need to: send the same request with the same key.

| Answer | Next request |
| --- | --- |
| None: the connection failed or timed out | Send it again with the same key. |
| `429`, with a `Retry-After` header | Wait that many seconds, then send it again with the same key. |
| `500`, `502`, `503` or `504`, such as `503 BOARD_STORAGE_BUSY` | Wait a few seconds, longer each time, then send it again with the same key. |
| `200` or `201`, with or without `idempotency-replayed: true` | Done. Make a new key for the next change. |
| `409 IDEMPOTENCY_KEY_REUSED` | You already used the key, in the last 24 hours, for this kind of write with a different body. If it came on a resend, the first request ran: read the resource before deciding. Otherwise make a new key. |
| Any other error (`400`, `403`, `404`, `409`, `413`, `415`, `422`) | Fix the cause, then send it with a new key. |

The rules behind the table:

- **A key is a UUID.** Anything else, or no header, is refused with `400 BOARD_IDEMPOTENCY_KEY_REQUIRED`. `uuidgen` makes a random one; step 1 derives one from the run.
- **A key is yours, per kind of write.** Keys are remembered per person, so your tokens and your app sessions share them, and separately for each kind of write: creating an issue, changing one, moving one, commenting, and so on. The same UUID on a create and on a comment are two different keys, and reusing one for another kind of write runs it as a new request. Use a new key for each new change anyway; it's clearer.
- **Same key, different body, same kind of write** is refused with `409 IDEMPOTENCY_KEY_REUSED`. So resend the same body, without the line that exports the key:
  - When a command pipes its body into `curl --data-binary @-`, run the whole pipeline again, not only `curl`: on its own, `curl` reads the body from its input, so it waits for you to type one or sends an empty body.
  - When the body is built from values you read from the server, such as revisions, those values change once the first request has run, and a rebuilt body differs. Save the body to a file before the first send (`jq … > body.json`, then `--data-binary @body.json`) and resend that file. If you rebuilt it anyway and get `409 IDEMPOTENCY_KEY_REUSED`, the first request ran.
- **An error doesn't use up the key** for issue and comment writes: nothing was saved, so the same key with a corrected body runs normally. A new key is never wrong, though, and image uploads are different: an upload the server read but refused (`413`, `415`, `422`) keeps its key, and resending it answers `409 BOARD_ASSET_FAILED`. See [Attach screenshots to issues](/docs/cookbook/api/attach-images).
- **Where `429` comes from.** Board issue and comment writes have no request limit. Image uploads answer `429 BOARD_IMAGE_BUSY` when the server is busy decoding another image, and GitHub reads answer `429 BOARD_GITHUB_RATE_LIMITED` while GitHub limits Filestor. Both send `Retry-After` when they know how long to wait.

## Check that it worked

The issue is on the board, filed once:

```sh
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  --data-urlencode "q=$TITLE" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
  | jq '[.items[] | { key, title, state, lastWork: .lastWork.client }]'
```

One item has your title, and `lastWork` is the job's label (or `unknown` without a `Filestor-Client` header). After a repeat failure, the issue's comments hold one comment per failed run. In the app, the issue's card on the board reads **Last change: … via API**, and each of the job's comments **via API**.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400 BOARD_INVALID_INPUT` | A value breaks a rule; `error` says which, such as `Title must be 1–240 characters`, `Unknown priority` or `Due date must be YYYY-MM-DD` | Fix the value |
| `400 BOARD_ASSIGNEE_INELIGIBLE` | The assignee can't be assigned on this board: not an editor, admin or owner | Pick a member from step 1 |
| `400 BOARD_IDEMPOTENCY_KEY_REQUIRED` | No `Idempotency-Key`, or not a UUID | Send a UUID |
| `422` with `"type": "validation"` | A field is missing or has the wrong type, such as no `title`, or `priority` as a string | Fix the body |
| `400 BOARD_INVALID_QUERY` | A search value is wrong, such as `q` longer than 256 characters or an unknown `state` | Fix the query |
| `401 INVALID_API_TOKEN` | The token is wrong, expired or revoked | Check the CI secret; see [Create an API token](/docs/cookbook/api/create-a-token) |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:write` (or `boards:read` to search) | Create a token with the **Board agent** template |
| `403 BOARD_FORBIDDEN` | Your role is viewer, so you can't write to boards or list assignees | Ask an admin for the editor role |
| `404 BOARD_NOT_FOUND`, `404 BOARD_ISSUE_NOT_FOUND` | The board or issue ID is wrong, or you can't read it | Check `BOARD_ID`; search again |
| `409 BOARD_ARCHIVED`, `409 BOARD_ISSUE_ARCHIVED` | The board or the issue is archived | Restore it, or let the job file a new issue |
| `409 BOARD_LIMIT` | The limit is 10,000 issues per board, including archived issues, or 1,000 comments per issue. | If the board is full, set `BOARD_ID` to another board with space and create the issue with a new key. If the discussion is full, open a follow-up issue. |
| `409 IDEMPOTENCY_KEY_REUSED` | See [When to resend with the same key](#when-to-resend-with-the-same-key) | |
| `402 SUBSCRIPTION_REQUIRED` | The workspace's subscription has lapsed | Fix billing |

## Next

- [Update issues](/docs/cookbook/api/update-issues): close the issue from the job when the build passes again.
- [Attach screenshots to issues](/docs/cookbook/api/attach-images): add a screenshot of the failure.
- [Comment on issues](/docs/cookbook/api/comment-on-issues)
