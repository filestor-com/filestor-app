---
order: 13
path: /docs/cookbook/api/comment-on-issues
navTitle: Comment on Issues
title: Comment on issues and ask questions
description: Add, list and edit comments on a board issue, ask a question that marks the issue as needing input, and mark a question answered.
---

Post progress notes on an issue, read its discussion, and ask a question when a script or agent needs a person's decision before it goes on. A question marks the issue **Needs input** until someone answers it. In the app, comments are on the issue's page: **Add a comment**, the box **Ask as a question (shows as Needs input until answered)**, and **Mark answered** on an open question.

## Decide first

**Comment or question.** You choose when posting (`intent`), and it can't be changed afterwards.

| | Comment (`"intent": "comment"`, the default) | Question (`"intent": "question"`) |
| --- | --- | --- |
| Shows | In the discussion | In the discussion, and the issue shows **Needs input** |
| The issue's `openQuestion` | Unchanged, unless it answers the open question (below) | Becomes this question |
| Found by | | `awaitingInput=true` when listing issues, and the work summary's `awaitingInput` count |

An issue has at most one open question. Posting a question doesn't notify anyone; people find it through **Needs input**.

**How a question closes.** The question's `question.state` and `question.reason` record how:

| What happens | `state` | `reason` |
| --- | --- | --- |
| Someone other than its author posts a comment on the issue | `answered` | `reply` |
| Anyone who can write marks it answered (step 5) | `answered` | `marked` |
| Someone asks a new question on the issue | `replaced` | `replaced` |

The author's own comments leave the question open, so an agent can add detail to its question without closing it.

**Who can do what.**

| Action | Who |
| --- | --- |
| Read comments | Anyone who can read the board |
| Comment, ask, mark answered | Editors, admins and owners |
| Edit a comment | Only its author |
| Remove or redact a comment | The app only: **Remove my comment**, or **Redact comment** for admins and owners |

**Limits.** A comment is Markdown, 1–16,384 bytes of UTF-8, and not only spaces. An issue holds up to 1,000 comments. Comments can't be added to, or edited on, an archived issue or board. To show a screenshot in a comment, see [Attach screenshots to issues](/docs/cookbook/api/attach-images).

## Before you start

- A token with `boards:read` and `boards:write`: the **Board agent** template, with the **editor** role or higher. Reading needs only `boards:read`. See [Create an API token](/docs/cookbook/api/create-a-token).
- The board's and the issue's IDs: [Create a board](/docs/cookbook/api/create-a-board), step 3, and [Update issues](/docs/cookbook/api/update-issues), step 1.
- `curl`, `jq` and `uuidgen`.

Posting, editing and marking answered each need an `Idempotency-Key` holding a new UUID. If an answer is lost, run only the `curl` command again, in the same shell, so it reuses the key: see [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key). Send `Filestor-Client` as described there to label the work.

## Steps

1. **Add a comment.**

   ```sh
   export COMMENT_KEY=$(uuidgen)
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Idempotency-Key: $COMMENT_KEY" \
     -H 'Filestor-Client: my-agent/1.0' \
     -H 'Content-Type: application/json' \
     -d '{ "body": "Reproduced on Firefox 133; a fix is in progress." }' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   ```

   For a longer body, build it with `jq -n --arg body "$TEXT" '{ body: $body }'` and pipe it with `--data-binary @-`. A successful answer is `HTTP 201` with the comment:

   ```json
   {
     "id": "…",
     "issueId": "…",
     "body": "Reproduced on Firefox 133; a fix is in progress.",
     "redactedAt": null,
     "author": { "userId": "…", "name": "Ada" },
     "bodyRev": "1",
     "createdAt": "2026-11-25T02:28:08.121Z",
     "updatedAt": "2026-11-25T02:28:08.121Z",
     "intent": "comment",
     "origin": "token",
     "clientLabel": "my-agent/1.0",
     "question": null
   }
   ```

   `origin` is `token` for work through the API and `session` for work in the app.

2. **Ask a question.** The same call, with `"intent": "question"`:

   ```sh
   export QUESTION_KEY=$(uuidgen)
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Idempotency-Key: $QUESTION_KEY" \
     -H 'Content-Type: application/json' \
     -d '{ "body": "Should the fix also cover Safari 17?", "intent": "question" }' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   ```

   A successful answer is `HTTP 201` with the comment, `"intent": "question"` and `"question": { "state": "open", "reason": null, "resolvedAt": null, "resolvedBy": null }`. Keep its `id`:

   ```sh
   export QUESTION_ID='<question comment id>'
   ```

   The issue now has `openQuestion` set to `{ "commentId": "…", "author": { "userId": "…", "name": "Ada" }, "createdAt": "…" }`, and the board shows it as **Needs input**.

3. **Wait for the answer.** Read the issue until `openQuestion` is `null` or holds another question. A reply from the question's author, the token's own user, doesn't count: if that's you, for example because the script uses your token and nobody else works on the board, reply and then mark the question answered (step 5):

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" \
     | jq '.openQuestion'
   ```

   Then read the question to see how it closed, and the newest comments for the reply:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments/$QUESTION_ID" \
     | jq '.question'
   ```

   A successful answer is `HTTP 200` with the comment; its `question` is, for example, `{ "state": "answered", "reason": "reply", "resolvedAt": "…", "resolvedBy": { "userId": "…", "name": "Grace" } }`. To find every issue still waiting across the board, list issues with `awaitingInput=true`, as in [Report on a board](/docs/cookbook/api/report-on-a-board).

4. **List the comments.** Oldest first by default; `order=desc` gives newest first:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'order=desc' --data-urlencode 'limit=20' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments" \
     | jq '{ nextCursor, items: [.items[] | { author: .author.name, intent, body, createdAt }] }'
   ```

   A successful answer is `HTTP 200` with `{ items, nextCursor }`, 50 comments per page unless `limit` (1–100) says otherwise. While `nextCursor` isn't `null`, send it as `cursor` with the same `order` for the next page. A removed comment has `body` `null` and `redactedAt` set.

5. **Mark a question answered** when it was settled elsewhere, such as in a call, so no reply will come:

   ```sh
   export ANSWER_KEY=$(uuidgen)
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Idempotency-Key: $ANSWER_KEY" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/questions/$QUESTION_ID/answer"
   ```

   A successful answer is `HTTP 200` with the issue, its `openQuestion` `null`. The question becomes `answered` with reason `marked`. Marking a question that's already closed answers `200` and changes nothing, unless a newer question is open: then it's refused with `409 BOARD_QUESTION_CHANGED`, and `conflict.openQuestionCommentId` names the open one.

6. **Edit a comment** you wrote. Send its current `bodyRev`, as for any revision (see [Update issues](/docs/cookbook/api/update-issues)):

   ```sh
   export EDIT_KEY=$(uuidgen)
   export COMMENT_ID='<comment id>'
   curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Idempotency-Key: $EDIT_KEY" \
     -H 'Content-Type: application/json' \
     -d '{ "body": "Reproduced on Firefox 133 and 134; a fix is in progress.", "expectedBodyRev": "1" }' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments/$COMMENT_ID"
   ```

   A successful answer is `HTTP 200` with the comment, `bodyRev` one higher. If someone edited it in the app meanwhile, the answer is `409 BOARD_FIELD_CONFLICT` with the current text and revision in `conflict.fields.body`.

## Check that it worked

The issue's activity records each comment, edit and answer, without their text:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/activity" \
  | jq -c '.items[] | { action, actor: .actor.name, origin, clientLabel }'
```

```json
{"action":"comment_created","actor":"Ada","origin":"token","clientLabel":"my-agent/1.0"}
{"action":"question_answered","actor":"Ada","origin":"token","clientLabel":"unknown"}
{"action":"comment_updated","actor":"Ada","origin":"token","clientLabel":"unknown"}
```

A comment that answers a question by replying is only a `comment_created` row; the question's `reason` says `reply`. In the app, the comments show on the issue's page, marked **via API** for token work.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400 BOARD_INVALID_INPUT` | The body is empty, only spaces, or over 16,384 bytes; or the revision isn't a valid one | Shorten or fix the body |
| `409 BOARD_QUESTION_CHANGED` | A newer question is open on the issue; `conflict.openQuestionCommentId` names it | Mark that one answered, if that's what you mean |
| `404 BOARD_COMMENT_NOT_FOUND` | No such comment on this issue; on mark answered, also a comment that isn't a question | Check the IDs |
| `403 BOARD_FORBIDDEN` | You're editing someone else's comment, or your role is viewer | Only the author can edit; ask an admin for the editor role to comment |
| `409 BOARD_COMMENT_REDACTED` | The comment was removed | Post a new comment instead |
| `409 BOARD_FIELD_CONFLICT` | The comment changed since you read `bodyRev` | Read it again and merge your edit |
| `409 BOARD_LIMIT` | The issue has 1,000 comments | File a follow-up issue |
| `409 BOARD_ISSUE_ARCHIVED`, `409 BOARD_ARCHIVED` | The issue or board is archived | Restore it first: [Archive issues](/docs/cookbook/api/archive-issues) |
| `404 BOARD_ISSUE_NOT_FOUND` | The issue ID is wrong | [Update issues](/docs/cookbook/api/update-issues), step 1 |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:write` | Create a token with the **Board agent** template |
| `400 BOARD_IDEMPOTENCY_KEY_REQUIRED`, `409 IDEMPOTENCY_KEY_REUSED` | The key is missing or not a UUID, or was used for a different comment | See [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key) |

## Next

- [Attach screenshots to issues](/docs/cookbook/api/attach-images)
- [Report on a board](/docs/cookbook/api/report-on-a-board)
