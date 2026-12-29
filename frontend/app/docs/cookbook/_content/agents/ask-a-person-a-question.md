---
order: 30
path: /docs/cookbook/agents/ask-a-person-a-question
navTitle: Ask a Person a Question
title: Ask a person a question from an agent
description: Have an agent post a question on an issue, wait for a person's answer, and close the question once it has one.
---

When an agent needs a decision it shouldn't make alone, it asks on the issue instead of guessing. A question is a comment that marks the issue as waiting for a person: the issue's card and list row show **Needs input**, the board's **Needs input** count goes up, and the question stays open until someone answers it. The agent then checks for the answer and carries on.

## Decide first

**Question or comment.** Post a question only when the agent can't continue without an answer. A question is a comment with `"intent": "question"`, fixed once posted. An issue has at most one open question: asking a new one closes the previous one as replaced. Comments and questions in general, with their limits, are on [Comment on issues and ask questions](/docs/cookbook/api/comment-on-issues).

**Who answers, and how the question closes.** Whether a reply closes it depends on whose account the agent uses ([Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent)):

| What happens | Closes the question? | `question.reason` |
| --- | --- | --- |
| Someone other than the question's author comments on the issue | Yes, as answered | `reply` |
| The question's author comments, from the app or through the API | No: it stays open | |
| Anyone who can write to the board chooses **Mark answered**, or the API marks it answered | Yes, as answered | `marked` |
| The agent asks a new question | Yes, as replaced | `replaced` |

So if the agent uses your token, your reply in the app is the author's own comment and leaves the question open. Either choose **Mark answered** after you reply, or let the agent mark it once it has read your reply (step 4).

**How long the agent waits.** Nothing notifies the agent: it checks. Either stay on the issue and check every few minutes, or move on to other work and, at the start of each run, check its **In progress** issues (`state=in_progress` and `assignee=me`) with steps 2 and 3. The issue stays claimed while it waits, and issues with an open question are skipped when picking new work ([Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end), step 2).

## Before you start

- The agent set up as in [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent), with a token that has `boards:read` and `boards:write`, and the issue claimed as in [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end), with `ISSUE_ID` exported.
- `curl`, `jq` and `uuidgen`.

Each write exports a new `Idempotency-Key`; when to resend with the same key is in [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key).

## Steps

1. **Ask the question.** Make it answerable in one line, and say what the agent will do with each answer:

   ```sh
   export QUESTION_KEY=$(uuidgen)
   jq -n --arg body 'Should the redirect keep the query string? If yes I will pass it through; if no I will drop it.' \
     '{ body: $body, intent: "question" }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $QUESTION_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         -o question.json \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   export QUESTION_ID=$(jq -r '.id' question.json)
   export ASKED_AT=$(jq -r '.createdAt' question.json)
   ```

   A successful answer is `HTTP 201` with the question, open:

   ```json
   {
     "id": "d5b7e130-…",
     "body": "Should the redirect keep the query string? …",
     "author": { "userId": "…", "name": "Ada" },
     "createdAt": "2026-11-25T02:27:25.493Z",
     "intent": "question",
     "origin": "token",
     "clientLabel": "claude-code/2.1.0",
     "question": { "state": "open", "reason": null, "resolvedAt": null, "resolvedBy": null },
     …
   }
   ```

   The issue's `openQuestion` now points at it:

   ```json
   { "commentId": "d5b7e130-…", "author": { "userId": "…", "name": "Ada" }, "createdAt": "2026-11-25T02:27:25.493Z" }
   ```

2. **Check whether it's still open.** Read the issue's `openQuestion`:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" \
     | jq --arg q "$QUESTION_ID" 'if .openQuestion.commentId == $q then "open" else "closed" end'
   ```

   `"closed"` means someone answered it by replying or marking it, or a newer question replaced it. `"open"` means it's still waiting, unless the only reply came from the question's own author (see **Decide first**), which step 3 finds.

3. **Read the replies.** List the comments posted after the question, newest first. A reply from a person in the app has `origin` `session`; a reply through the API from another account has a different `author`:

   ```sh
   export AGENT_USER_ID=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/principal" | jq -r '.user.id')
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'order=desc' --data-urlencode 'limit=50' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments" \
     | jq --arg at "$ASKED_AT" --arg me "$AGENT_USER_ID" \
       '[.items[] | select(.createdAt > $at and .body != null and (.origin == "session" or .author.userId != $me))
        | { author: .author.name, origin, createdAt, body }]'
   ```

   A successful answer lists the replies, or `[]` while there are none:

   ```json
   [ { "author": "Ada", "origin": "session", "createdAt": "2026-11-25T02:41:10.022Z", "body": "Yes, keep it." } ]
   ```

   With no reply yet, wait a few minutes and go back to step 2.

4. **Mark it answered** once the agent has its answer and step 2 still says `"open"`:

   ```sh
   export ANSWER_KEY=$(uuidgen)
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
     -H "Idempotency-Key: $ANSWER_KEY" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/questions/$QUESTION_ID/answer"
   ```

   A successful answer is `HTTP 200` with the issue, its `openQuestion` now `null`. Marking a question that is already closed also answers `HTTP 200` and changes nothing, unless a newer question is open on the issue: then it's `409 BOARD_QUESTION_CHANGED` (see **If something goes wrong**).

5. **Carry on, and say so.** Comment what the agent will do with the answer, as in [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end), step 5.

## Check that it worked

Get the question. Its `question` says how and by whom it closed:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments/$QUESTION_ID" | jq '.question'
```

```json
{ "state": "answered", "reason": "marked", "resolvedAt": "2026-11-25T02:27:44.913Z", "resolvedBy": { "userId": "…", "name": "Ada" } }
```

In the app, **Needs input** is gone from the issue, and the comment shows **Question · answered by Ada**.

To see every issue still waiting for a person, list them with `awaitingInput=true`; in the app, choose the **Needs input** count above the board, or **Filters** → **Needs input**:

```sh
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" --data-urlencode 'awaitingInput=true' \
  "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" | jq -r '.items[] | "\(.key)  \(.title)"'
```

## If something goes wrong

| Answer or symptom | What it means | What to do |
| --- | --- | --- |
| The question stays open after you replied | You are its author: the agent uses your account | Choose **Mark answered**, or let the agent mark it (step 4) |
| `409 BOARD_QUESTION_CHANGED` on Mark answered | A newer question is open on the issue; `conflict.openQuestionCommentId` is its ID | Answer that one instead |
| `404 BOARD_COMMENT_NOT_FOUND` | The ID isn't a question on this issue | Use the `id` from step 1 |
| `400 BOARD_INVALID_INPUT` | The body is empty or over 16,384 bytes | Shorten it; put long context in a plain comment first |
| `409 BOARD_LIMIT` | The issue already has 1,000 comments | Ask on a new issue that links to this one |
| `409 BOARD_ISSUE_ARCHIVED` | The issue was archived while waiting | Stop working on it |
| `403 BOARD_FORBIDDEN` | The token's user is a viewer | See [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) |

## Next

- [Review what agents did](/docs/cookbook/agents/review-what-agents-did): what people see of the agent's questions and work.
- [Comment on issues](/docs/cookbook/api/comment-on-issues): editing comments and reading long threads.
