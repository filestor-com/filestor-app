---
order: 20
path: /docs/cookbook/agents/work-an-issue-end-to-end
navTitle: Work an Issue End to End
title: Work an issue end to end
description: Have an agent pick the most urgent issue waiting for it, claim it so no one else takes it, report progress, and finish it or hand it back.
---

The calls a coding agent makes for one issue, from picking it to finishing it. On the board, people see the issue move to **In progress** with the agent as assignee, its comments arrive with the agent's tool name, and the issue move to **Done**, or back to **Todo** with a comment saying why.

## Decide first

**Which issues the agent takes.**

| The agent lists… | Use it when | What follows |
| --- | --- | --- |
| `assignee=me`: issues assigned to the agent's user | People choose the agent's work by assigning it | Nothing runs until someone assigns an issue. If the agent shares your account, it also takes issues you assigned to yourself; see [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent). |
| `assignee=unassigned`: issues no one has taken | The agent should help itself from the **Todo** column | The claim (step 4) assigns the issue to the agent, so two agents can't take the same one: the second gets `409`. |

Both lists use `state=todo`. Issues in **Backlog** aren't ready to be worked. A `state` is a category, whatever the board names its columns: `state=todo` lists every Todo column, and the claim's `in_progress` puts the issue in the board's first In progress column ([Update issues](/docs/cookbook/api/update-issues)).

**Which first.** The list comes in board order, the order people arranged the column in, not by priority. The steps sort it: priority 1 (**Urgent**) first, then 2 **High**, 3 **Medium**, 4 **Low**, and 0 (**None**) last, keeping board order within each priority. They also skip issues with an open question (`openQuestion` not null): those are waiting for a person.

**How the claim changes the issue.** The claim sets the state and the assignee in one request, and only if neither changed since the agent read the issue. Changing the state this way puts the issue at the end of the **In progress** column; to choose its position, use Move an issue instead, as in [Update issues](/docs/cookbook/api/update-issues).

**How it ends.**

| The agent… | Do this | Use it when |
| --- | --- | --- |
| Finishes the work | Comment what changed, then set the state to `done` (step 6) | The work needs no review, or is already merged |
| Opens a pull request | Comment the link and leave the issue **In progress** | The board's workspace has GitHub connected: merging the pull request moves the issue to **Done** ([Link pull requests to issues](/docs/cookbook/agents/link-pull-requests-to-issues)) |
| Needs a decision | Ask a question and keep the issue | [Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question) |
| Can't finish | Comment why, then set the state to `todo` and the assignee to `null` (step 7) | Someone else should pick it up |

## Before you start

- The agent set up as in [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent): the `FILESTOR_BASE_URL`, `FILESTOR_API_TOKEN`, `BOARD_ID` and `FILESTOR_CLIENT_LABEL` exports, and a token with `boards:read` and `boards:write`.
- The **Editor** role or higher for the token's user, so issues can be assigned to it.
- `curl`, `jq` and `uuidgen`.

Every write needs an `Idempotency-Key`. Each step exports a new one on its own line, so if an answer is lost you run the step's command again without that line, in the same shell (the whole command, including the `jq` that builds the body), and it can't make the change twice. When to resend with the same key and when to use a new one is in [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key). Revisions and `409` conflicts in general are on [Update issues](/docs/cookbook/api/update-issues).

## Steps

1. **Find the agent's member ID.** Issues are assigned by member ID, which `GET /api/principal` returns:

   ```sh
   export MEMBER_ID=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/principal" \
     | jq -r '.organization.memberId')
   ```

2. **Pick the next issue.** List the waiting issues, skip those with an open question, and take the most urgent:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'state=todo' --data-urlencode 'assignee=me' --data-urlencode 'limit=100' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
     | jq '[.items[] | select(.openQuestion == null)]
           | sort_by(if .priority == 0 then 5 else .priority end)
           | first // empty | { id, key, title, priority }'
   ```

   A successful answer is the issue to work on, or nothing when no issue is waiting:

   ```json
   { "id": "55cca311-…", "key": "WEB-12", "title": "Fix the sign-in redirect", "priority": 2 }
   ```

   The list returns up to 100 issues a page; if `nextCursor` isn't null, more are waiting, and you can narrow the list with `priority=1,2`. Export the ID:

   ```sh
   export ISSUE_ID='<issue id>'
   ```

3. **Read the issue.** Save it: its description is the task, and its `revisions` are what the claim checks against.

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" -o issue.json
   jq '{ key, title, description, state, assignee, revisions: (.revisions | { state, assignee }) }' issue.json
   ```

   ```json
   {
     "key": "WEB-12",
     "title": "Fix the sign-in redirect",
     "description": "After signing in, people land on the home page instead of the page they asked for…",
     "state": "todo",
     "assignee": null,
     "revisions": { "state": "1", "assignee": "1" }
   }
   ```

   Check that it's still waiting: another agent, or a person, may have taken it since step 2. A claim sent with the revisions you just read would succeed and take it from them, because the claim checks revisions, not the previous state:

   ```sh
   jq -e '.state == "todo" and .archivedAt == null and .openQuestion == null' issue.json
   ```

   It prints `true` when the issue is still yours to claim. On `false`, go back to step 2 and pick again.

   Read the comments too, oldest first, as in [Comment on issues](/docs/cookbook/api/comment-on-issues): people often add details there.

4. **Claim it.** Set the state to `in_progress` and the assignee to the agent, each with the revision just read. The answer is saved as `claimed.json` for the later steps:

   ```sh
   export CLAIM_KEY=$(uuidgen)
   jq --arg me "$MEMBER_ID" \
     '{ set: { state: "in_progress", assigneeMemberId: $me },
        expected: { state: .revisions.state, assigneeMemberId: .revisions.assignee } }' issue.json \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $CLAIM_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         -o claimed.json \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID"
   jq '{ key, state, assignee, revisions, code, conflict }' claimed.json
   ```

   A successful answer is `HTTP 200` with the claimed issue. A revision goes up only for a field that changed, so an issue already assigned to the agent keeps its `assignee` revision:

   ```json
   {
     "key": "WEB-12",
     "state": "in_progress",
     "assignee": { "memberId": "…", "name": "Ada" },
     "revisions": { "state": "2", "assignee": "2", … },
     "lastWork": { "at": "…", "by": { "userId": "…", "name": "Ada" }, "origin": "token", "client": "claude-code/2.1.0" },
     …
   }
   ```

   `HTTP 409` with `BOARD_FIELD_CONFLICT` means someone changed the state or the assignee after step 3, so the claim changed nothing. `conflict.fields` shows what the issue holds now:

   ```json
   { "error": "Someone else changed this issue", "code": "BOARD_FIELD_CONFLICT", "conflict": { "fields": { "state": { "value": "in_progress", "revision": "2" } } } }
   ```

   Don't claim it again with the new revisions: someone else has it. Go back to step 2.

5. **Report progress.** Comment when you start, at each milestone, and with what you changed. Comments are Markdown:

   ```sh
   export COMMENT_KEY=$(uuidgen)
   jq -n --arg body 'Started. Plan: reproduce the redirect, fix it, open a pull request.' '{ body: $body }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $COMMENT_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   ```

   A successful answer is `HTTP 201` with the comment:

   ```json
   {
     "id": "f01e0a03-…",
     "issueId": "55cca311-…",
     "body": "Started. Plan: reproduce the redirect, fix it, open a pull request.",
     "author": { "userId": "…", "name": "Ada" },
     "intent": "comment",
     "origin": "token",
     "clientLabel": "claude-code/2.1.0",
     "question": null,
     …
   }
   ```

   A comment doesn't change the issue's revisions. Screenshots are on [Attach screenshots to issues](/docs/cookbook/api/attach-images).

6. **Finish.** Set the state to `done`, expecting the state revision from the claim:

   ```sh
   export DONE_KEY=$(uuidgen)
   jq '{ set: { state: "done" }, expected: { state: .revisions.state } }' claimed.json \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $DONE_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID"
   ```

   A successful answer is `HTTP 200` with `"state": "done"` and a new `stateChangedAt`. A `409` here means a person, or a merged pull request, changed the state while the agent worked: read the issue again and don't overwrite their change.

7. **Or hand it back.** If the agent can't finish, comment why (as in step 5), then put the issue back in **Todo** without an assignee:

   ```sh
   export HANDBACK_KEY=$(uuidgen)
   jq '{ set: { state: "todo", assigneeMemberId: null },
         expected: { state: .revisions.state, assigneeMemberId: .revisions.assignee } }' claimed.json \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $HANDBACK_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID"
   ```

   A successful answer is `HTTP 200` with `"state": "todo"` and `"assignee": null`.

## Check that it worked

Read the issue's history. Each change the agent made is a row with `origin` `token` and the agent's `clientLabel`:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/activity" \
  | jq -c '.items[] | { action, fields, actor: .actor.name, origin, clientLabel }'
```

```json
{"action":"fields_updated","fields":["state","assignee"],"actor":"Ada","origin":"token","clientLabel":"claude-code/2.1.0"}
{"action":"comment_created","fields":[],"actor":"Ada","origin":"token","clientLabel":"claude-code/2.1.0"}
{"action":"fields_updated","fields":["state"],"actor":"Ada","origin":"token","clientLabel":"claude-code/2.1.0"}
```

On the board, the issue is in the **Done** column (or back in **Todo**), and the board's **Activity** shows each change with **via Claude Code**.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `409 BOARD_FIELD_CONFLICT` on the claim | Someone took or moved the issue after you read it | Pick another issue (step 2) |
| `409 BOARD_FIELD_CONFLICT` when finishing or handing back | A person or a merged pull request changed the state; `conflict.fields.state.value` says to what | Read the issue again; leave their change in place |
| `400 BOARD_ASSIGNEE_INELIGIBLE` | The member can't be assigned: it can't write to the board | Give the agent's account the **Editor** role or higher |
| `400 BOARD_INVALID_INPUT` | A field in `set` has no revision in `expected`, or a state or priority is unknown | Send the revision of every field you set, under the same key |
| `400 BOARD_IDEMPOTENCY_KEY_REQUIRED` | The write had no `Idempotency-Key` | Send one, as in each step |
| `409 IDEMPOTENCY_KEY_REUSED` | The key was already used for a different request | Export a new key; see [Create board issues from a script or CI](/docs/cookbook/api/create-issues-from-ci) |
| `409 BOARD_ISSUE_ARCHIVED` | Someone archived the issue | Stop working on it |
| `404 BOARD_ISSUE_NOT_FOUND` | Wrong ID: paths take the issue's `id`, not its key | Use `id` from the list |
| `403 BOARD_FORBIDDEN` | The token's user is a viewer | See [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:write` | Create a token with the **Board agent** template |

An issue left **In progress** by an agent that stopped halfway still shows the agent as assignee. Hand it back as in step 7, from any shell with a token, or move it in the app.

## Next

- [Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question)
- [Link pull requests to issues](/docs/cookbook/agents/link-pull-requests-to-issues)
- [Run agents from CI](/docs/cookbook/agents/run-agents-from-ci): the same claim from a scheduled job.
