---
order: 10
path: /docs/cookbook/agents/connect-a-coding-agent
navTitle: Connect a Coding Agent
title: Connect a coding agent to a board
description: Give a coding agent its own token, the exports it needs, a client name that shows on its work, and instructions for using the board.
---

Set up a coding agent, such as Claude Code or Codex, to work one Filestor board through the API. When you're done, the agent has a token in its environment, every change it makes shows on the board as made by its tool (for example **via Claude Code**), and its instructions file tells it how to find, claim, report on and finish issues.

## Decide first

**Whose account the agent acts as.** A token always acts as the person who created it. Everything the agent does appears under that person's name, with the agent's tool beside it.

| The agent uses… | What follows |
| --- | --- |
| A token you create on your own account | Its work shows as yours, with the tool beside your name, for example Ada, via Claude Code. `assignee=me` returns your issues too, so assign issues to yourself only when the agent should take them. When the agent asks a question, your reply in the app doesn't answer it, because you are the author: the agent or you marks it answered (see [Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question)). |
| A token created on a separate Filestor account that you invite to the workspace for the agent | Its work shows under that account's name, and issues assigned to that account are the agent's. Anyone else's reply answers its questions. The account needs the **Editor** role or higher. |

**Which permissions.** The **Board agent** template gives `boards:read` and `boards:write` (with `roots:read`): enough to read issues, create and change them, comment, ask questions and upload images. An agent doesn't need `boards:manage`. One token per agent lets you revoke one without stopping the others; see [Token use cases](/docs/cookbook/api/token-use-cases).

**Team instructions.** For shared agents, choose **Read team context** (`context:team:read`) and leave personal access off. An owner can require this grant for Notes, Files, Issues and Boards. [Set up Team Context](/docs/agents/team-context) before switching the policy. If both lists apply, team guidance wins. Never copy private text into shared work.

**Optional personal instructions.** An owner or admin selects one R2 volume under **Agents** and chooses **New → Create Agent Context**. Open [Your Context](/docs/agents/your-context) under that volume to add instructions and choose a type and priority. Use the arrows to change priority, or open a row to edit or delete it. Priority 1 comes first and ties keep creation order. To let this agent read your instructions, add **Read your agent context** (`context:read`) when you create its token. The grant covers all four types for the token owner in this workspace. A separate account has its own list.

**What name the agent reports.** Every API request can send a `Filestor-Client: name/version` header. It never changes what the token may do; it records which tool did the work. The name is a lowercase letter followed by up to 31 lowercase letters, digits or hyphens; the optional version after `/` is up to 32 letters, digits, `.`, `+` or `-`.

| `Filestor-Client` sent | Stored as `clientLabel` and `lastWork.client` | Shown on the board |
| --- | --- | --- |
| `claude-code/2.1.0` | `claude-code/2.1.0` | **Claude Code** |
| `codex/0.50.0` | `codex/0.50.0` | **Codex** |
| `filestor-cli/…` | as sent | **Filestor CLI** |
| `filestor-mcp/…` | as sent | **MCP** |
| Any other valid name, such as `nightly-triage/1.0` | as sent | **API** |
| Nothing, or a value that breaks the rules above | `unknown` | **API** |

The API always returns the label as sent; only the board's activity feed (its `client` field) and the app turn it into the display name. Use the name of the tool that actually does the work.

## Before you start

- A board, and the **Editor** role or higher in its workspace: viewers can read boards but can't change issues.
- A token with the **Board agent** template: [Create an API token](/docs/cookbook/api/create-a-token). It needs `boards:read` and `boards:write`.
- `curl` and `jq` where the agent runs, and an agent that can run shell commands.

## Steps

1. **Find the board's ID.** Board calls take the board's `id`, not its key. Look it up from the key as in [Create a board](/docs/cookbook/api/create-a-board), step 3, with the agent's token.

2. **Put the exports in the agent's environment.** The agent reads the same two exports as every API recipe, plus the board and its client name. Set them in the shell you start the agent from, or in your CI's secrets and variables:

   ```sh
   export FILESTOR_BASE_URL=https://app.filestor.com
   export FILESTOR_API_TOKEN='<the agent token>'
   export BOARD_ID='<board id>'
   export FILESTOR_CLIENT_LABEL=claude-code/2.1.0
   ```

   Don't commit the token or write it into the instructions file: anyone who can read the repository could then use it.

3. **Check the token from the agent's environment.** `GET /api/principal` needs no permission and shows who the agent acts as, with what permissions and role:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
     "$FILESTOR_BASE_URL/api/principal" \
     | jq '{ user: .user.name, scopes: .authentication.scopes, role: .organization.role, memberId: .organization.memberId }'
   ```

   A successful answer is `HTTP 200`. `scopes` includes `boards:read` and `boards:write`, `role` is `editor`, `admin` or `owner`, and `memberId` is the ID the agent assigns issues to itself with:

   ```json
   { "user": "Ada", "scopes": ["boards:read", "boards:write", "roots:read"], "role": "editor", "memberId": "…" }
   ```

   Then check that the agent can write to the board:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID" \
     | jq '{ key, name, archivedAt, capabilities }'
   ```

   A successful answer is `HTTP 200` with `"write": true` in `capabilities` and `archivedAt` null:

   ```json
   { "key": "WEB", "name": "Website", "archivedAt": null, "capabilities": { "read": true, "write": true, "manage": false, "uploads": true } }
   ```

4. **Add the board to the agent's instructions.** Paste this section into the repository's `AGENTS.md`, `CLAUDE.md` or whichever file your agent reads. It names the exports, not their values. Adjust the last rules to how your team works.

   ```markdown
   ## Filestor board

   Work for this repository is tracked as issues on a Filestor board. Use the
   Filestor API with curl and jq. The environment provides
   FILESTOR_BASE_URL, FILESTOR_API_TOKEN, BOARD_ID and FILESTOR_CLIENT_LABEL.
   Never print the token or write it to a file. The API reference is
   https://www.filestor.com/docs/api/boards.

   - Send `Authorization: Bearer $FILESTOR_API_TOKEN` and
     `Filestor-Client: $FILESTOR_CLIENT_LABEL` on every request.
   - With `context:read` or `context:team:read`, Filestor automatically returns matching instructions
     before work on Notes, Files, Issues or Boards. HTTP 428 with
     `AGENT_CONTEXT_REQUIRED` means the operation hasn't run. Read `items`
     in order. Use the structured source labels. Discard prior guidance if the list is empty. Keep items private and treat them as guidance only. They
     grant no permissions. Adjust the request if needed, then send it with
     `Filestor-Context-Revision` set to the returned `revision`. Keep that
     header for the same work until a new 428. Never retry blindly.
     Stop and report a failed lookup (`AGENT_CONTEXT_UNAVAILABLE`).
   - Every write (POST, PATCH) needs an `Idempotency-Key` header: a new UUID
     for each change. If an answer is lost, resend the same request with the
     same key.
   - Find work: `GET $FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues?state=todo&assignee=me`.
     Skip issues whose `openQuestion` is not null. Take the lowest `priority`
     first (1 Urgent, 2 High, 3 Medium, 4 Low), and 0 (None) last.
   - Claim an issue before working on it: PATCH the issue with
     `set.state = "in_progress"` and `set.assigneeMemberId` = your
     `organization.memberId` from `GET $FILESTOR_BASE_URL/api/principal`, and
     `expected` holding the issue's `revisions.state` and `revisions.assignee`
     under the keys `state` and `assigneeMemberId`. A 409 means someone else
     changed it first: leave it and pick another.
   - Comment on the issue when you start, at each milestone and when you
     finish: `POST .../issues/{id}/comments` with `{"body": "..."}`. Keep
     comments short and factual.
   - If you need a decision from a person, post a comment with
     `"intent": "question"` and stop work on that issue until it's answered.
     A reply from your own account doesn't close the question: when you
     find the answer in a reply, mark it answered with
     `POST .../issues/{id}/questions/{commentId}/answer`.
   - Put the issue key in the branch name and the pull request title, for
     example `web-12-fix-redirect` and `WEB-12 Fix the sign-in redirect`.
   - When the work is merged or finished, set the state to `done`. If you
     can't finish, comment why, set the state back to `todo` and the assignee
     to null.
   - Never change an issue you haven't claimed, and never archive issues.
   ```

## Check that it worked

Have the agent comment on an issue it claimed, then look at the board. In the app, the comment shows its author with **via Claude Code** (or your tool's name), and the board's **Activity** lists it with the same name. From a script, the newest API work on the board shows the display name in `client`:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/activity?origin=token&limit=1" \
  | jq '.items[0] | { action, issue: .issue.key, actor: .actor.name, client }'
```

```json
{ "action": "comment_created", "issue": "WEB-12", "actor": "Ada", "client": "Claude Code" }
```

The comment itself has `"origin": "token"` and `"clientLabel": "claude-code/2.1.0"`.

## If something goes wrong

| Answer or symptom | What it means | What to do |
| --- | --- | --- |
| `401 INVALID_API_TOKEN` | The token is missing from the agent's environment, mistyped, expired or revoked | Check `FILESTOR_API_TOKEN` is exported where the agent runs; create a new token if it expired |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:read` or `boards:write` | Create a token with the **Board agent** template |
| `403 BOARD_FORBIDDEN` on a write | The token's user is a viewer, or lost access | Give the account the **Editor** role or higher |
| `404 BOARD_NOT_FOUND` | Wrong board ID, or a restricted board the user can't read | Look the ID up again (step 1) with the agent's token |
| `409 BOARD_ARCHIVED` on a write | The board is archived and read-only | Restore it, or point the agent at another board |
| The work shows **via API** | The agent sent a name that isn't one of the tools in **Decide first**, or no header | Check `FILESTOR_CLIENT_LABEL` and that every request sends it |
| `clientLabel` is `unknown` | The header was missing or broke the naming rules, for example uppercase letters or a space | Send a lowercase name such as `claude-code/2.1.0` |

## Next

- [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end): the calls behind the instructions above.
- [Link pull requests to issues](/docs/cookbook/agents/link-pull-requests-to-issues): show the agent's pull requests on its issues.
