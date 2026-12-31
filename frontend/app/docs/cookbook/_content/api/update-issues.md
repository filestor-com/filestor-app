---
order: 12
path: /docs/cookbook/api/update-issues
navTitle: Update Issues
title: Update issues and move them through your workflow
description: Change an issue's state, priority, assignee, title, description or due date, move it to a place in a column, and handle the 409 conflict when someone changed it first.
---

Change an issue from a script or an agent: move it to **In progress** or **Done**, raise its priority, assign it, edit its text or due date, or put it at a particular place in a column. Every change names the revision it expects, so it never silently overwrites someone else's. This page owns how revisions and `409` conflicts work; other recipes link here. In the app, the same changes are made on the issue's page and by dragging cards on the board.

## Decide first

**Update or move.**

| Call | Changes | Use it for |
| --- | --- | --- |
| Update (`PATCH`) | Any of `title`, `description`, `state`, `priority`, `assigneeMemberId`, `dueDate`, in one request | Field changes, including a new state when the position doesn't matter |
| Move (`POST …/move`) | `state` and the position in that state's column | Putting the issue at the top of a column, or before a particular issue |

**States and columns.** An issue's `state` is its category: `backlog`, `todo`, `in_progress`, `done` or `canceled`. A board can have several columns in one category; [Get a board's layout](/docs/api/boards#get-layout) lists them. (Issues don't show a token their `stateId` yet: that waits for the command-line tool's next update.) Sending `state` alone moves the issue to the board's first column of that category, or leaves it where it is if it's already in that category, so the steps below work on any board. To pick a particular column, send `stateId` instead, with its revision under `expected.stateId` (or as `expectedStateRev` for Move); sent together, the two must agree.

**How revisions work.** Each field of an issue has its own revision, a decimal string that starts at `"1"` and goes up by one with every write that changes the field. A write sends, for each field it changes, the revision it last read; if the field has changed since, the write is refused with `409 BOARD_FIELD_CONFLICT` and nothing is changed, not even the fields that didn't conflict.

| You change | Send the revision in | Read it from |
| --- | --- | --- |
| `title`, `description`, `state`, `priority`, `dueDate` | `expected.<same name>` | `revisions.<same name>` |
| `assigneeMemberId` | `expected.assigneeMemberId` | `revisions.assignee` |
| State and position, with Move | `expectedStateRev`, `expectedOrderRev` | `revisions.state`, `revisions.order` |
| Archived or not | `expectedArchiveRev` | `revisions.archive` (see [Archive issues](/docs/cookbook/api/archive-issues)) |
| A comment's text | `expectedBodyRev` | the comment's `bodyRev` (see [Comment on issues](/docs/cookbook/api/comment-on-issues)) |
| A board's archived state | `expectedSettingsRev` | the board's `settingsRev` (see [Create a board](/docs/cookbook/api/create-a-board)) |

Because each field is checked on its own, your change to the priority isn't refused when someone has edited the title meanwhile. Setting a field to the value it already has changes nothing: its revision stays, and no activity is recorded.

**What to do on a conflict.** The `409` answer carries the current value and revision of each conflicting field. Decide per field:

| You want | Then |
| --- | --- |
| Your value to win anyway | Send it again with the new revision from the conflict |
| Their change to stand | Stop; the issue already says what it should |
| Both, as with a description edited by two people | Merge the current value with yours, then send it with the new revision |

Never resend with a higher revision you made up: a revision you didn't read means overwriting a change you haven't seen.

**Issues imported from GitHub.** Importing GitHub issues was removed, and the copies became regular issues: you edit and move them like any other issue. See [Follow pull requests](/docs/cookbook/api/follow-pull-requests).

## Before you start

- A token with `boards:read` and `boards:write`: the **Board agent** template. Your role must be **editor**, admin or owner. See [Create an API token](/docs/cookbook/api/create-a-token).
- The board's ID: [Create a board](/docs/cookbook/api/create-a-board), step 3.
- `curl`, `jq` and `uuidgen`.

Every write here needs an `Idempotency-Key` holding a new UUID. If an answer is lost, run only the `curl` command again, in the same shell, so it reuses the key: see [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key). Send `Filestor-Client` as described there to label the work.

## Steps

1. **Find the issue and read its revisions.** Calls take the issue's `id`, not its key. Search for the key and keep the exact match:

   ```sh
   export ISSUE_ID=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'q=WEB-12' --data-urlencode 'archived=true' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
     | jq -r '.items[] | select(.key == "WEB-12") | .id')
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" \
     | jq '{ key, state, priority, assignee, dueDate, revisions }'
   ```

   A successful answer is `HTTP 200` with the issue:

   ```json
   {
     "key": "WEB-12",
     "state": "todo",
     "priority": 2,
     "assignee": null,
     "dueDate": null,
     "revisions": { "title": "1", "description": "1", "state": "1", "priority": "1", "assignee": "1", "dueDate": "1", "order": "1", "archive": "1" }
   }
   ```

2. **Find the assignee** if you're assigning the issue. Only members who can write to the board (editors, admins and owners) can be assigned:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'q=Ada' "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/assignees"
   ```

   A successful answer is `HTTP 200` with `{ "items": [{ "memberId": "…", "name": "Ada" }], "nextCursor": null }`, by name. `q` filters by name; without it, you get everyone, 50 per page (`limit` up to 100, then `cursor`). A viewer gets `403 BOARD_FORBIDDEN` here.

   ```sh
   export ASSIGNEE_ID='<memberId>'
   ```

3. **Change the fields.** Put the new values in `set` and, under the same names, the revisions you read in `expected`. This starts the work: state, priority, assignee and due date in one request:

   ```sh
   export UPDATE_KEY=$(uuidgen)
   jq -n --arg assignee "$ASSIGNEE_ID" '{
       set:      { state: "in_progress", priority: 1, assigneeMemberId: $assignee, dueDate: "2026-12-01" },
       expected: { state: "1", priority: "1", assigneeMemberId: "1", dueDate: "1" } }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $UPDATE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID"
   ```

   A successful answer is `HTTP 200` with the whole issue, each changed field's revision one higher:

   ```json
   {
     "key": "WEB-12",
     "state": "in_progress",
     "priority": 1,
     "assignee": { "memberId": "…", "name": "Ada" },
     "dueDate": "2026-12-01",
     "stateChangedAt": "2026-11-25T02:27:48.259Z",
     "revisions": { "title": "1", "description": "1", "state": "2", "priority": "2", "assignee": "2", "dueDate": "2", "order": "1", "archive": "1" },
     …
   }
   ```

   The other fields work the same way: `{ "set": { "title": "…" }, "expected": { "title": "1" } }`. To unassign, set `assigneeMemberId` to `null`; to clear the due date, `dueDate` to `null`. An update doesn't choose where the issue lands in the new state's column; to choose, move it (step 5).

4. **Handle a conflict.** If someone changed a field after you read it, the answer is `HTTP 409` and nothing was changed. `conflict.fields` holds each conflicting field, by the name you sent, with its current value and revision:

   ```json
   {
     "error": "Someone else changed this issue",
     "code": "BOARD_FIELD_CONFLICT",
     "conflict": { "fields": { "priority": { "value": 1, "revision": "2" } } }
   }
   ```

   Decide as in **Decide first**. To make your value win, send it again with the revision from the conflict and a new key:

   ```sh
   export UPDATE_KEY=$(uuidgen)
   curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Idempotency-Key: $UPDATE_KEY" \
     -H 'Content-Type: application/json' \
     -d '{ "set": { "priority": 3 }, "expected": { "priority": "2" } }' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID"
   ```

   For an assignee, the conflict's `value` is the stored member ID. For a move, the conflict holds `state` and `order`, with `order`'s `value` always `null`.

5. **Move the issue to a place in a column.** Name the state, the issue to put it before (`null` for the end of the column), and the current state and order revisions. To put it at the top of **In progress**, read the column's first issue:

   ```sh
   export BEFORE_ID=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'state=in_progress' --data-urlencode 'limit=2' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
     | jq -r --arg self "$ISSUE_ID" 'first(.items[] | select(.id != $self) | .id) // empty')
   export REVS=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" | jq -c .revisions)
   export MOVE_KEY=$(uuidgen)
   jq -n --arg before "$BEFORE_ID" --argjson revs "$REVS" '{
       state: "in_progress",
       beforeIssueId: (if $before == "" then null else $before end),
       expectedStateRev: $revs.state, expectedOrderRev: $revs.order }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $MOVE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/move"
   ```

   The list is in board order, so its first issue in a state is the top of that column. The filter skips the issue you're moving, which can't be its own anchor (`409 BOARD_ANCHOR_CHANGED`): if it's already first, it's placed before the next one, which leaves it first, and in an otherwise empty column `beforeIssueId` is `null`. A successful answer is `HTTP 200` with the moved issue, `revisions.order` one higher, and `revisions.state` too when the state changed. The issue you name in `beforeIssueId` must be in the target state and not archived; otherwise the move is refused with `409 BOARD_ANCHOR_CHANGED`: read the column again and retry.

## Check that it worked

Read the issue's activity, oldest first:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/activity" \
  | jq -c '.items[] | { action, fields, origin, clientLabel }'
```

Your update is a `fields_updated` row naming the changed fields (`assignee` for the assignee), and a move a `moved` row with `["state","order"]`, or `["order"]` within the same column:

```json
{"action":"fields_updated","fields":["priority","assignee","dueDate"],"origin":"token","clientLabel":"unknown"}
{"action":"moved","fields":["state","order"],"origin":"token","clientLabel":"unknown"}
```

In the app, the card is in its new column and place.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `409 BOARD_FIELD_CONFLICT` | A field changed since you read it; `conflict.fields` has the current values | Step 4 |
| `409 BOARD_ANCHOR_CHANGED` | `beforeIssueId` isn't an active issue in the target state any more, or is the issue itself | Read the column and move again |
| `409 BOARD_ORDER_DENSE` | There's no room left at that position | Choose another position, such as the end (`null`) |
| `409 BOARD_ISSUE_ARCHIVED`, `409 BOARD_ARCHIVED` | The issue or its board is archived | Restore it first: [Archive issues](/docs/cookbook/api/archive-issues) |
| `400 BOARD_INVALID_INPUT` | `error` says what: `Nothing to change`, `Missing expected revision for <field>`, `Unknown field: <name>`, `Invalid expected revision`, or a value's rule | Fix the body. `expected` uses the `set` names: `assigneeMemberId`, not `assignee` |
| `400 BOARD_ASSIGNEE_INELIGIBLE` | The member can't be assigned: not an editor, admin or owner | Pick one from step 2 |
| `422` with `"type": "validation"` | A field has the wrong type, such as a revision sent as a number | Send revisions as strings, `"2"` |
| `404 BOARD_ISSUE_NOT_FOUND` | The issue ID is wrong, or you used the key | Look up the ID (step 1) |
| `403 BOARD_FORBIDDEN` | Your role is viewer | Ask an admin for the editor role |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:write` | Create a token with the **Board agent** template |
| `400 BOARD_IDEMPOTENCY_KEY_REQUIRED`, `409 IDEMPOTENCY_KEY_REUSED` | The key is missing or not a UUID, or was used for a different update | See [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key) |

## Next

- [Comment on issues](/docs/cookbook/api/comment-on-issues)
- [Archive issues](/docs/cookbook/api/archive-issues)
- [Report on a board](/docs/cookbook/api/report-on-a-board)
