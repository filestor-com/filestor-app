---
order: 15
path: /docs/cookbook/api/report-on-a-board
navTitle: Report on a Board
title: Report on a board's work
description: Read a board's issues with filters and pagination, what was closed since a date, an issue's history, the board's activity feed and its work summary, and build a weekly digest.
---

Read a board for a dashboard, a stand-up note or a weekly digest: which issues are open and with whom, what was finished this week, what needs someone's input, and what changed recently. Everything here only reads. In the app, the same views are the board's filters (**Status**, **Assignee**, **Priority**, **Last worked via**, **Closed**, **Needs input**), the counts above the board, and the board's activity.

## Decide first

**Which read answers your question.**

| You want | Read |
| --- | --- |
| Issues in some states, for someone, of some priority | List issues with filters (step 1) |
| Issues finished or canceled since a date | List issues with `closedSince` (step 3) |
| Everything that happened to one issue | The issue's activity (step 4) |
| What changed on the board recently, and who changed it | The board's activity feed (step 5) |
| A few counts at a glance | The work summary (step 6) |

**Filters for listing issues.** Filters combine: an issue must match all of them. Values within one filter, such as `state=todo,in_progress`, are alternatives.

| Filter | Values |
| --- | --- |
| `state` | Comma-separated categories: `backlog`, `todo`, `in_progress`, `done`, `canceled` |
| `stateId` | Comma-separated column IDs from [Get a board's layout](/docs/api/boards#get-layout), for a board with several columns in one category. An ID the board doesn't have matches nothing |
| `priority` | Comma-separated: `0` None, `1` Urgent, `2` High, `3` Medium, `4` Low |
| `assignee` | A member ID (a UUID), `me`, or `unassigned`. Any other value is `400 BOARD_INVALID_QUERY` |
| `q` | Up to 256 characters: issues whose title or description contains every word, or whose key or number it is |
| `closedSince` | `YYYY-MM-DD`: issues in `done` or `canceled` whose state changed on or after 00:00 UTC that day |
| `awaitingInput` | `true`: only issues with an open question |
| `lastWorkedVia` | `session` (last worked in the app) or `token` (through the API) |
| `prRollup` | `open`, `failing` or `awaiting_review`, for linked pull requests. `merged_open_issue` matched only issues imported from GitHub and matches none since imports were removed |
| `archived` | `true` also includes archived issues; they're left out otherwise |
| `sort` | `rank`, board order (the default), or `updated`, most recently changed first |

**Pages.** Every list returns up to `limit` items (1–100, 50 by default) and a `nextCursor`. Send it as `cursor`, with the same filters, until it's `null`. A cursor works only with the filters it came from. The issue list also returns `total`, the number of all matching issues, so a count needs only one page.

**What activity tells you.** Activity records what changed and who changed it, but never the old or new values: a `fields_updated` row says `["priority"]`, not from what to what. Each row's `origin` says where the change came from: `session` (the app), `token` (the API) or `github_sync` (GitHub, with no person as `actor`).

## Before you start

- A token with `boards:read`. Any role that can read the board will do, including viewer. See [Token use cases](/docs/cookbook/api/token-use-cases).
- The board's ID: [Create a board](/docs/cookbook/api/create-a-board), step 3.
- `curl` and `jq`; for the digest, GNU `date` (on macOS, see step 7).

## Steps

1. **List issues with filters.** Your open issues of priority Urgent, High or Medium:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'assignee=me' \
     --data-urlencode 'state=todo,in_progress' \
     --data-urlencode 'priority=1,2,3' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
     | jq '{ total, nextCursor, items: [.items[] | { key, title, state, priority, dueDate }] }'
   ```

   A successful answer is `HTTP 200` with the matching issues in board order:

   ```json
   {
     "total": 2,
     "nextCursor": null,
     "items": [
       { "key": "WEB-30", "title": "Nightly build fails on main", "state": "in_progress", "priority": 1, "dueDate": "2026-12-01" },
       { "key": "WEB-31", "title": "Fix the sign-in redirect", "state": "todo", "priority": 2, "dueDate": null }
     ]
   }
   ```

   Each item is a whole issue, as in [Update issues](/docs/cookbook/api/update-issues), with `assignee`, `openQuestion`, `lastWork` and, on boards that follow GitHub, `pullRequests`.

2. **Page through a long list.** Repeat the request with `cursor` until `nextCursor` is `null`:

   ```sh
   CURSOR=''
   while :; do
     PAGE=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       --data-urlencode 'state=backlog,todo' --data-urlencode 'limit=100' \
       ${CURSOR:+--data-urlencode "cursor=$CURSOR"} \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues")
     jq -r '.items[] | "\(.key)\t\(.title)"' <<<"$PAGE"
     CURSOR=$(jq -r '.nextCursor // empty' <<<"$PAGE")
     [ -n "$CURSOR" ] || break
   done
   ```

3. **What was closed since a date.**

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'closedSince=2026-11-18' --data-urlencode 'state=done' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
     | jq '{ total, items: [.items[] | { key, title, stateChangedAt }] }'
   ```

   A successful answer is `HTTP 200` with the issues finished on or after that day, `stateChangedAt` when each was moved to **Done**. Without `state=done`, canceled issues are included too. Archived issues count only with `archived=true`. An issue created directly in `done`, and never moved since, has `stateChangedAt` `null` and isn't included.

4. **One issue's history.** Oldest first:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/activity" \
     | jq -c '.items[] | { sequence, action, fields, actor: .actor.name, origin, clientLabel, createdAt }'
   ```

   A successful answer is `HTTP 200` with `{ items, nextCursor }`:

   ```json
   {"sequence":"58","action":"created","fields":[],"actor":"Ada","origin":"token","clientLabel":"nightly-ci/1.0","createdAt":"2026-11-25T02:26:44.991Z"}
   {"sequence":"61","action":"fields_updated","fields":["priority","assignee","dueDate"],"actor":"Ada","origin":"token","clientLabel":"unknown","createdAt":"2026-11-25T02:27:30.410Z"}
   {"sequence":"64","action":"moved","fields":["state","order"],"actor":"Ada","origin":"session","clientLabel":null,"createdAt":"2026-11-25T02:27:48.259Z"}
   ```

   `action` is one of `created`, `fields_updated`, `moved`, `archived`, `restored`, `comment_created`, `comment_updated`, `comment_redacted`, `question_answered`, `source_closed`, `source_reopened` (a GitHub copy's source issue), and `pr_hidden` (a manager hid a linked pull request). A pull request that moves an issue shows as `moved` with `origin` `github_sync`; linking a pull request and changes to it aren't recorded as rows of their own. `clientLabel` is the `Filestor-Client` a token sent, `unknown` without one, and `null` for app and GitHub work.

5. **The board's recent activity.** Newest first, across every issue; `origin` narrows it to the app (`session`), the API (`token`) or GitHub (`github_sync`):

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'origin=token' --data-urlencode 'limit=20' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/activity" \
     | jq -c '.items[] | { action, fields, issue: .issue.key, actor: .actor.name, client, createdAt }'
   ```

   A successful answer is `HTTP 200` with `{ items, nextCursor }`. Each item is an activity row plus the `issue` it belongs to (`{ id, key, archived }`); instead of the raw label, `client` is a display name: `Claude Code`, `Codex`, `Filestor CLI` or `MCP` for those tools, `API` for any other token work, and `null` for the app and GitHub:

   ```json
   {"action":"fields_updated","fields":["state","assignee"],"issue":"WEB-33","actor":"Ada","client":"Codex","createdAt":"2026-11-25T02:28:15.875Z"}
   {"action":"comment_created","fields":[],"issue":"WEB-32","actor":"Ada","client":"API","createdAt":"2026-11-25T02:28:08.121Z"}
   ```

6. **The work summary.** Counts for the issues that match the same filters as the list (`state`, `priority`, `assignee`, `archived`, `q`, `closedSince`):

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/work-summary"
   ```

   A successful answer is `HTTP 200`:

   ```json
   {
     "snapshotAt": "2026-11-25T02:29:12.556Z",
     "work": { "status": "ok", "inProgressLastViaToken": 2, "awaitingInput": 1 },
     "pullRequests": { "status": "ok", "withOpenPrs": 3, "withFailingChecks": 1 }
   }
   ```

   | Count | Issues |
   | --- | --- |
   | `work.inProgressLastViaToken` | In progress, last worked on through the API |
   | `work.awaitingInput` | With an open question |
   | `pullRequests.withOpenPrs` | With an open linked pull request |
   | `pullRequests.withFailingChecks` | With a linked pull request whose checks fail |

   Each group is counted on its own: one that took too long is `{ "status": "error", "code": "BOARD_SUMMARY_TIMEOUT" }` while the other still has its counts; ask again later. `pullRequests` is `{ "status": "not_applicable" }` on a board without a linked GitHub repository.

7. **A weekly digest.** This script prints a Markdown digest of the board: finished this week, in progress, needing input, and new this week. Post its output to a chat channel or an issue:

   ```sh
   #!/usr/bin/env bash
   # A weekly digest of one board, as Markdown on standard output.
   set -euo pipefail
   : "${FILESTOR_BASE_URL:?}" "${FILESTOR_API_TOKEN:?}" "${BOARD_ID:?}"
   SINCE=$(date -u -d '7 days ago' +%F)   # macOS: date -u -v-7d +%F

   # Every issue matching the filters given as arguments, one JSON object per line.
   issues() {
     local cursor='' page
     while :; do
       page=$(curl -sS --fail-with-body -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         --data-urlencode 'limit=100' "$@" ${cursor:+--data-urlencode "cursor=$cursor"} \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues")
       jq -c '.items[]' <<<"$page"
       cursor=$(jq -r '.nextCursor // empty' <<<"$page")
       [ -n "$cursor" ] || break
     done
   }

   echo "## Week since $SINCE"
   echo
   echo "### Done"
   issues --data-urlencode "closedSince=$SINCE" --data-urlencode 'state=done' \
     | jq -r '"- \(.key) \(.title)"'
   echo
   echo "### In progress"
   issues --data-urlencode 'state=in_progress' \
     | jq -r '"- \(.key) \(.title) (\(.assignee.name // "unassigned"))"'
   echo
   echo "### Needs input"
   issues --data-urlencode 'awaitingInput=true' \
     | jq -r '"- \(.key) \(.title)"'
   echo
   echo "### New this week"
   issues --data-urlencode 'state=backlog,todo,in_progress' \
     | jq -r --arg since "$SINCE" 'select(.createdAt >= $since) | "- \(.key) \(.title)"'
   ```

   Its output looks like this:

   ```text
   ## Week since 2026-11-18

   ### Done
   - WEB-31 Fix the sign-in redirect

   ### In progress
   - WEB-30 Nightly build fails on main (Ada)
   - WEB-2 Import issues from GitHub (unassigned)

   ### Needs input

   ### New this week
   - WEB-30 Nightly build fails on main
   ```

   To post the digest as a comment on a standing "Weekly digest" issue, send it as the body of the comment call in [Comment on issues](/docs/cookbook/api/comment-on-issues), step 1, which also needs `boards:write`.

## Check that it worked

Compare a count with the app: open the board, set the same filters, and the number of issues shown matches `total` from the list. For the summary, the counts above the board match `work-summary` for the same filters.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400 BOARD_INVALID_QUERY` | A filter value is wrong; `error` says which, such as `limit must be 1–100`, `Unknown state`, `Unknown priority`, `closedSince must be a YYYY-MM-DD date`, `assignee must be me, unassigned or a member ID`, `origin must be session, token or github_sync` | Fix the value |
| `400 BOARD_INVALID_CURSOR` | The cursor is damaged, or came from a request with other filters | Start again without `cursor` |
| `422` with `"type": "validation"` | A value isn't one the endpoint lists, such as `sort=priority` or `archived=yes` | Use `sort=rank` or `updated`; `archived=true` or `false` |
| `404 BOARD_NOT_FOUND`, `404 BOARD_ISSUE_NOT_FOUND` | The board or issue ID is wrong, or you can't read it | Look up the ID again |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:read` | Create a token that has it |
| `402 SUBSCRIPTION_REQUIRED` | The workspace's subscription has lapsed | Fix billing |

## Next

- [Follow pull requests](/docs/cookbook/api/follow-pull-requests): the pull requests behind `prRollup` and the summary's pull request counts.
- [Archive issues](/docs/cookbook/api/archive-issues): archive what the digest shows as done.
