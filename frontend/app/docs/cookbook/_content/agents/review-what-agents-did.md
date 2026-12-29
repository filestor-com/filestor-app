---
order: 50
path: /docs/cookbook/agents/review-what-agents-did
navTitle: Review What Agents Did
title: Review what agents did on a board
description: See which issues agents are working on, what they changed and which questions wait for you, in the app or from a script.
---

For the people working beside agents: where a board shows agent work, and how to narrow it down. Everything an agent does through an API token is marked as API work and carries the agent's tool name, so you can tell it from work done in the browser and from moves GitHub made.

## Decide first

**Where to look.**

| You want to know | In the app | From a script |
| --- | --- | --- |
| How many issues agents have in progress, and how many wait for an answer | The counts above the board: **In progress · last via API & agents** and **Needs input** | `GET …/work-summary` |
| What happened recently across the board | The board's **Activity** | `GET …/activity?origin=token` |
| Which issues agents worked on last | **Filters** → **Last worked via** → **API & agents** | `GET …/issues?lastWorkedVia=token` |
| What an agent said or asked on one issue | The issue's comments, marked **via Claude Code** and so on | `GET …/issues/{issueId}/comments` |
| Every change to one issue | The issue's **Activity** | `GET …/issues/{issueId}/activity` |

**What "agent work" means.** Filestor can't tell an agent from any other script: it marks work done with an API token (`origin` `token`) and shows the name the tool reported in its `Filestor-Client` header. The names **Claude Code**, **Codex**, **Filestor CLI** and **MCP** are shown for those tools; any other script shows as **API**. The person's name is always the token's owner. The table in [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) lists the labels.

| `origin` | Shown as | Means |
| --- | --- | --- |
| `session` | **browser** in the board's **Activity** | A person in the app |
| `token` | **via** and the tool's name | An API token: an agent, a CI job or a script |
| `github_sync` | **sync**, with **GitHub** as the actor | A move made by a linked pull request, or, before GitHub imports were removed, GitHub sync of an imported issue |

**What activity records.** Each row says who changed which fields, never the old or new values. To see what a change did, open the issue.

**Last work.** Each issue keeps who last worked on it and how (`lastWork`). Comments, edits, moves and questions update it; moves made by GitHub don't. **In progress · last via API & agents** counts **In progress** issues whose last work came through a token, so an issue a person touched last isn't counted, even if an agent did most of it.

## Before you start

- Access to the board in the app. Any role that can read the board can see all of this.
- For the script steps, a token with `boards:read` and the `FILESTOR_BASE_URL`, `FILESTOR_API_TOKEN` and `BOARD_ID` exports: [Create an API token](/docs/cookbook/api/create-a-token).

## Steps

### In the app

1. **Open the board.** Above the issues, **In progress · last via API & agents** counts the issues agents are working on, and **Needs input** the issues with an open question. With a linked GitHub repository, **With open PRs** and **Failing checks** follow. Choose a count to show those issues; it adds its filters, which you remove from the chips under **Filters**.

2. **Read the board's Activity.** On a wide screen it's the column beside the issues; otherwise choose **Activity**. Newest first, each row names the person, what changed and the issue, then the time and how: **via Claude Code**, **browser** or **sync**. For example, **Ada changed status on WEB-12**, then **2 min ago · via Claude Code**. Choose **Load more** for older rows.

3. **Open an issue** to see the agent's comments, each with its tool beside the author, its questions marked **Question · open** until answered, and the issue's own **Activity**. On a card, **Last change: Ada via Claude Code · 5 min ago** says the agent was the last to touch the issue.

4. **Steer.** Answer an open question by commenting, or choose **Mark answered**. Reassign, move or cancel an issue as you would any other. An agent that follows these recipes changes a field only at the revision it last read, so after your change its next change to that field fails with a conflict, and it reads the issue again instead of undoing yours.

### From a script

1. **Get the counts.** The work summary takes the same filters as the issue list, such as `assignee`:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/work-summary" | jq .
   ```

   A successful answer is `HTTP 200`:

   ```json
   {
     "snapshotAt": "2026-11-25T02:26:40.688Z",
     "work": { "status": "ok", "inProgressLastViaToken": 3, "awaitingInput": 1 },
     "pullRequests": { "status": "ok", "withOpenPrs": 2, "withFailingChecks": 0 }
   }
   ```

   `pullRequests` is `{ "status": "not_applicable" }` on a board without a linked GitHub repository.

2. **Read recent API work.** The board feed, newest first, with `origin=token` for token work only. `client` is the display name:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'origin=token' --data-urlencode 'limit=20' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/activity" \
     | jq -c '.items[] | { createdAt, issue: .issue.key, action, fields, actor: .actor.name, client }'
   ```

   ```json
   {"createdAt":"2026-11-25T02:27:55.798Z","issue":"WEB-12","action":"fields_updated","fields":["state"],"actor":"Ada","client":"Claude Code"}
   {"createdAt":"2026-11-25T02:27:24.456Z","issue":"WEB-12","action":"comment_created","fields":[],"actor":"Ada","client":"Claude Code"}
   ```

   Pass the answer's `nextCursor` as `cursor` for older rows.

3. **List the issues agents worked on last**, most recently updated first. `sort=updated` orders by the issue's `updatedAt`, which changes with its fields but not with comments, while `lastWork.at` also moves with a comment, so the times printed may not be in order:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'lastWorkedVia=token' --data-urlencode 'sort=updated' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues" \
     | jq -r '.items[] | "\(.key)  \(.state)  \(.lastWork.client)  \(.lastWork.at)  \(.title)"'
   ```

   Here `lastWork.client` is the label as the tool sent it, such as `claude-code/2.1.0`, or `unknown`.

Summaries over longer periods, such as what closed this week, are on [Report on a board](/docs/cookbook/api/report-on-a-board).

## Check that it worked

The count **In progress · last via API & agents** matches `work.inProgressLastViaToken`, and the issues it shows when chosen are those of step 3 with `state` `in_progress`.

## If something goes wrong

| Answer or symptom | What it means | What to do |
| --- | --- | --- |
| A count shows **—**, or `status` is `error` | The count couldn't be computed in time | Choose **Retry**, or read the summary again; the issues listed are still current |
| Agent work shows **via API** | The agent sent no `Filestor-Client` header, or a name Filestor doesn't display | Set it up as in [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) |
| Two agents look the same | They use the same account and send the same client name | Give each its own token and name; see [Token use cases](/docs/cookbook/api/token-use-cases) |
| `400 BOARD_INVALID_QUERY` | `origin` isn't `session`, `token` or `github_sync`, or `lastWorkedVia` isn't `session` or `token` | Fix the parameter |
| `400 BOARD_INVALID_CURSOR` | The cursor came from a different list or filters | Start again without `cursor` |
| `404 BOARD_NOT_FOUND` | Wrong board ID, or a board you can't read | Check the ID |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:read` | Create a token with it |

## Next

- [Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question): how agents ask, and how questions close.
- [Report on a board](/docs/cookbook/api/report-on-a-board)
